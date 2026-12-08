import type { EnvironmentDriverSpec } from "../../environments/index.ts";
import { ComputeRefusal } from "../model/index.ts";
import type {
  ComputeEnvironmentPlacement,
  ComputeFit,
  ComputeHost,
  ComputeHostRegistry,
  ComputePlacement,
  ComputePool,
  ComputeResources,
  ComputeRoom,
  ComputeStartStatus
} from "../model/index.ts";
import type { ComputePoolDirectory } from "../pools/index.ts";
import type { ComputeFleetStore } from "../storage/index.ts";
import { chooseComputeHost } from "./choose-compute-host.ts";
import { ComputePlacementQueue } from "./placement-queue.ts";
import { computeRoomMath } from "./room-math.ts";
import type { ComputeJoinAttestation, ComputePoolGrants } from "./types.ts";

export type ComputeFleetManagerOptions = {
  store: ComputeFleetStore;
  registry: ComputeHostRegistry;
  pools: ComputePoolDirectory;
  grants: ComputePoolGrants;
  /** Whether the host's control connection is up now (the channel's word, not the record's). */
  online(hostId: string): boolean;
  /** M2: proves a provisioned pool's host is the machine Core created; without it no such host is placed on. */
  attest?: ComputeJoinAttestation;
  /**
   * Sends a host that just connected its runner image and how runners reach their gateway
   * (`host.configure`). When given, nothing is placed on a host until its configure succeeded.
   */
  configure?(host: ComputeHost): Promise<void>;
  /** The limits every environment runs with (the install's standard size). */
  standardLimits: ComputeResources;
  /** `compute.offlineAfterSeconds`, in milliseconds. */
  offlineAfterMs: number;
  now(): number;
  log?(line: string): void;
};

/** What the fleet knows at one moment: hosts not removed, every placement and every pool. */
export type ComputeFleetSnapshot = { hosts: ComputeHost[]; placements: ComputePlacement[]; pools: ComputePool[] };

type Waiter = {
  environmentId: string;
  workspaceId: string;
  accountId: string;
  poolId: string | null;
  status: ComputeStartStatus;
  onStatus: ((status: ComputeStartStatus) => void) | undefined;
  resolve(): void;
  reject(error: Error): void;
};

/** Placements that hold room on a host. */
const HOLDING = computeRoomMath.HOLDING;

/**
 * The fleet manager's placement half (design sections 5 and 7, D1): `waitForRoom` reserves room on
 * the best-fitting host at once, or queues the start (first in, first out, round-robin across
 * workspaces) and places it the moment room appears. The driver's `start` then only takes the
 * reservation. Every decision runs one after another in this process, which is the one process that
 * serves the data root (L2 ruling), and each is written to the store before it is answered.
 */
export class ComputeFleetManager implements ComputeRoom {
  private readonly queue = new ComputePlacementQueue<Waiter>();
  private readonly attested = new Set<string>();
  private readonly configured = new Set<string>();
  private readonly growing = new Set<string>();
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: ComputeFleetManagerOptions) {}

  get standardLimits(): ComputeResources {
    return this.options.standardLimits;
  }

  waitForRoom(spec: EnvironmentDriverSpec, options: { signal: AbortSignal; onStatus?: (status: ComputeStartStatus) => void }): Promise<void> {
    const { signal } = options;
    if (signal.aborted) return Promise.reject(abortError());
    return new Promise<void>((resolve, reject) => {
      const waiter: Waiter = { ...spec, poolId: null, status: "waiting-for-room", onStatus: options.onStatus, resolve, reject };
      const onAbort = (): void => {
        this.serial(() => this.drop(spec.environmentId)).catch((error: unknown) => this.log(`Dropping the reservation of ${spec.environmentId} failed: ${message(error)}`));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.serial(async () => {
        if (await this.place(spec)) {
          options.onStatus?.("placed");
          resolve();
          return;
        }
        const waiting = await this.options.store.getPlacement(spec.environmentId);
        waiter.poolId = waiting?.poolId ?? null;
        waiter.status = waiter.poolId !== null && this.growing.has(waiter.poolId) ? "starting-machine" : "waiting-for-room";
        if (this.queue.has(spec.environmentId)) this.queue.remove(spec.environmentId)?.reject(new ComputeRefusal("no-room-reserved", "A newer start of this environment is waiting instead."));
        this.queue.add(waiter);
        options.onStatus?.(waiter.status);
      }).catch((error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  }

  async fits(spec: EnvironmentDriverSpec): Promise<ComputeFit> {
    const pools = await this.usablePools(spec);
    if (pools.length === 0) return "never";
    const snapshot = await this.snapshot();
    const byId = new Map(snapshot.pools.map((pool) => [pool.poolId, pool]));
    const now = chooseComputeHost({ pools, hosts: snapshot.hosts, placements: snapshot.placements, limits: this.options.standardLimits, workspaceId: spec.workspaceId, placeable: (host) => this.placeable(host, byId.get(host.poolId)) });
    return now === null ? "later" : "now";
  }

  async environmentPlacement(environmentId: string): Promise<ComputeEnvironmentPlacement | undefined> {
    const placement = await this.options.store.getPlacement(environmentId);
    if (placement === null || placement.poolId === null) return undefined;
    const pool = await this.options.pools.get(placement.poolId);
    if (pool === null) return undefined;
    return { poolId: pool.poolId, poolOwner: pool.owner.kind, hostId: placement.hostId };
  }

  async hostState(environmentId: string): Promise<"online" | "host-offline" | "not-placed"> {
    const placement = await this.options.store.getPlacement(environmentId);
    if (placement === null || placement.hostId === null) return "not-placed";
    return this.options.online(placement.hostId) ? "online" : "host-offline";
  }

  /**
   * The driver's `start`: takes the reservation `waitForRoom` made and moves it to `starting` under
   * a new epoch. A reservation whose host went away or began draining is placed again; none is a
   * refusal, never a wait.
   */
  takeReservation(spec: EnvironmentDriverSpec): Promise<ComputePlacement> {
    return this.serial(async () => {
      let placement = await this.options.store.getPlacement(spec.environmentId);
      if (placement === null || placement.phase !== "reserved" || placement.hostId === null) throw noRoom();
      const host = await this.options.registry.getHost(placement.hostId);
      const pool = placement.poolId === null ? null : await this.options.pools.get(placement.poolId);
      if (host === null || pool === null || !this.placeable(host, pool)) {
        if (!await this.options.store.swapPlacement(spec.environmentId, expectation(placement), null)) throw noRoom();
        if (!await this.place(spec)) throw noRoom();
        placement = await this.options.store.getPlacement(spec.environmentId);
        if (placement === null || placement.phase !== "reserved" || placement.hostId === null) throw noRoom();
      }
      const epoch = await this.options.store.nextEpoch(spec.environmentId);
      if (epoch === null) throw new ComputeRefusal("not-found", "That environment has not been allocated.");
      const next: ComputePlacement = { ...placement, epoch, phase: "starting", sinceMs: this.options.now() };
      if (!await this.options.store.swapPlacement(spec.environmentId, expectation(placement), next)) throw noRoom();
      const owner = await this.options.pools.get(next.poolId ?? "");
      if (owner?.tenancy === "one-workspace-per-host" && next.hostId !== null) await this.options.registry.updateHost(next.hostId, { servingWorkspaceId: next.workspaceId });
      return next;
    });
  }

  /**
   * One immediate placement, without waiting (a restart the controller's reconcile asks for):
   * true when room is reserved or already held now.
   */
  reserveNow(spec: EnvironmentDriverSpec): Promise<boolean> {
    return this.serial(() => this.place(spec, false));
  }

  /** Moves a placement from one phase to another under its own epoch; false when it changed meanwhile. */
  movePhase(placement: ComputePlacement, phase: ComputePlacement["phase"]): Promise<boolean> {
    return this.serial(() => this.options.store.swapPlacement(placement.environmentId, expectation(placement), { ...placement, phase, sinceMs: this.options.now() }));
  }

  /** Ends a placement (stopped, released, or a start that failed) and places what waits for its room. */
  async finish(placement: ComputePlacement): Promise<boolean> {
    const done = await this.serial(async () => {
      if (!await this.options.store.swapPlacement(placement.environmentId, expectation(placement), null)) return false;
      if (placement.hostId !== null) await this.releaseServing(placement.hostId);
      return true;
    });
    await this.reschedule();
    return done;
  }

  /**
   * A host connected (its first inventory): it is configured, a provisioned pool's host is attested
   * (M2), and then waiting starts are placed.
   */
  async hostConnected(hostId: string): Promise<void> {
    const host = await this.options.registry.getHost(hostId);
    const pool = host === null ? null : await this.options.pools.get(host.poolId);
    if (host !== null && host.revokedAtMs === null && this.options.configure !== undefined) await this.configureHost(host);
    if (host !== null && pool !== null && pool.kind === "provisioned" && !this.attested.has(hostId) && host.machineId === null) {
      // It joined before Core recorded the machine it created: attested once the scaler links the two.
      this.log(`Host ${hostId} joined before its machine was recorded; it is attested when it is.`);
    } else if (host !== null && pool !== null && pool.kind === "provisioned" && !this.attested.has(hostId)) {
      const proven = this.options.attest === undefined ? false : await this.options.attest(host, pool);
      if (proven) {
        this.attested.add(hostId);
      } else {
        await this.options.registry.updateHost(hostId, { suspectReason: "The machine did not prove it is the one Core created for this pool." });
        await this.options.registry.recordActivity({ hostId, atMs: this.options.now(), kind: "attestation", detail: "The machine's identity could not be verified, so nothing is placed on it.", ok: false });
      }
    }
    await this.reschedule();
  }

  /** Places waiting starts, round by round, until a whole round places nothing. */
  reschedule(): Promise<void> {
    return this.serial(async () => {
      let progressed = true;
      while (progressed && this.queue.size > 0) {
        progressed = false;
        for (const waiter of this.queue.round()) {
          if (!await this.place(waiter)) continue;
          this.queue.remove(waiter.environmentId);
          this.queue.served(waiter.workspaceId);
          waiter.onStatus?.("placed");
          waiter.resolve();
          progressed = true;
        }
      }
    });
  }

  /** Marks a pool as growing (machines starting for its waiting starts) or not, and tells those starts. */
  setGrowing(poolId: string, growing: boolean): void {
    if (growing) this.growing.add(poolId);
    else this.growing.delete(poolId);
    for (const waiter of this.queue.list()) {
      if (waiter.poolId !== poolId) continue;
      const status: ComputeStartStatus = growing ? "starting-machine" : "waiting-for-room";
      if (waiter.status === status) continue;
      waiter.status = status;
      waiter.onStatus?.(status);
    }
  }

  /**
   * Hosts whose control connection is down: `reconnecting` until `compute.offlineAfterSeconds` has
   * passed since they were last seen, then `offline`. Their running environments stay placed and are
   * never started a second time elsewhere.
   */
  async checkOffline(): Promise<void> {
    const now = this.options.now();
    for (const host of await this.options.registry.listHosts()) {
      if (host.revokedAtMs !== null || this.options.online(host.hostId)) continue;
      const lastSeen = host.lastSeenAtMs ?? host.joinedAtMs;
      if (host.connection === "online") {
        await this.options.registry.updateHost(host.hostId, { connection: "reconnecting" });
      } else if (host.connection === "reconnecting" && lastSeen + this.options.offlineAfterMs <= now) {
        await this.options.registry.updateHost(host.hostId, { connection: "offline" });
        await this.options.registry.recordActivity({ hostId: host.hostId, atMs: now, kind: "offline", detail: "The host has been disconnected too long and counts as offline. Its running environments wait for it.", ok: false });
      }
    }
  }

  /** Whether a host takes new placements: connected, not draining, not suspect or removed, and attested when provisioned. */
  placeable(host: ComputeHost, pool: ComputePool | undefined | null): boolean {
    if (pool === undefined || pool === null || host.revokedAtMs !== null || host.suspectReason !== null || host.draining) return false;
    if (!this.options.online(host.hostId)) return false;
    if (this.options.configure !== undefined && !this.configured.has(host.hostId)) return false;
    return pool.kind === "enrolled" || this.attested.has(host.hostId);
  }

  /** Forgets a removed host's attestation and configuration. */
  forget(hostId: string): void {
    this.attested.delete(hostId);
    this.configured.delete(hostId);
  }

  async snapshot(): Promise<ComputeFleetSnapshot> {
    const hosts = (await this.options.registry.listHosts()).filter((host) => host.revokedAtMs === null);
    return { hosts, placements: await this.options.store.listPlacements(), pools: await this.options.pools.list() };
  }

  /** Waiting starts, oldest first, for demand. */
  waiting(): { environmentId: string; workspaceId: string; poolId: string | null }[] {
    return this.queue.list().map(({ environmentId, workspaceId, poolId }) => ({ environmentId, workspaceId, poolId }));
  }

  /** Reservation or wait: true when room is reserved (or held) now; otherwise, when `wait`, the start is recorded as waiting. */
  private async place(spec: EnvironmentDriverSpec, wait = true): Promise<boolean> {
    const { store } = this.options;
    const current = await store.getPlacement(spec.environmentId);
    if (current !== null && current.hostId !== null && HOLDING.has(current.phase)) return true;
    const pools = await this.usablePools(spec);
    const snapshot = await this.snapshot();
    const byId = new Map(snapshot.pools.map((pool) => [pool.poolId, pool]));
    const choice = chooseComputeHost({ pools, hosts: snapshot.hosts, placements: snapshot.placements, limits: this.options.standardLimits, workspaceId: spec.workspaceId, placeable: (host) => this.placeable(host, byId.get(host.poolId)) });
    const epoch = current?.epoch ?? (await store.getEnvironment(spec.environmentId))?.epoch ?? 0;
    const base = { environmentId: spec.environmentId, workspaceId: spec.workspaceId, accountId: spec.accountId, epoch, limits: this.options.standardLimits, sinceMs: this.options.now() };
    if (choice !== null) {
      return store.swapPlacement(spec.environmentId, expectation(current), { ...base, hostId: choice.host.hostId, poolId: choice.pool.poolId, phase: "reserved" });
    }
    if (wait && (current === null || current.phase !== "waiting")) {
      // A waiting start counts toward the first pool in its order that can grow, else the first (design section 7).
      const growable = pools.find((pool) => pool.machines !== null) ?? pools[0] ?? null;
      await store.swapPlacement(spec.environmentId, expectation(current), { ...base, hostId: null, poolId: growable?.poolId ?? null, phase: "waiting" });
    }
    return false;
  }

  /** The workspace's pools in order; a workspace-owned pool only with its owner's grant (H2). */
  private async usablePools(spec: EnvironmentDriverSpec): Promise<ComputePool[]> {
    const usable: ComputePool[] = [];
    for (const pool of await this.options.pools.orderFor(spec.workspaceId)) {
      if (pool.owner.kind === "install" || await this.options.grants.mayUsePool({ ...spec, pool })) usable.push(pool);
    }
    return usable;
  }

  private async drop(environmentId: string): Promise<void> {
    this.queue.remove(environmentId)?.reject(abortError());
    const placement = await this.options.store.getPlacement(environmentId);
    if (placement === null || (placement.phase !== "waiting" && placement.phase !== "reserved")) return;
    await this.options.store.swapPlacement(environmentId, expectation(placement), null);
    if (placement.phase === "reserved") void this.reschedule();
  }

  /** Configures a connected host; a failure is recorded on its row and leaves it taking nothing until it connects again. */
  private async configureHost(host: ComputeHost): Promise<void> {
    const configure = this.options.configure;
    if (configure === undefined) return;
    this.configured.delete(host.hostId);
    try {
      await configure(host);
      this.configured.add(host.hostId);
    } catch (error) {
      await this.options.registry.recordActivity({ hostId: host.hostId, atMs: this.options.now(), kind: "configure", detail: `The host could not be configured, so nothing is placed on it: ${message(error)}`, ok: false });
    }
  }

  /** Clears what a one-workspace host says it serves once it holds nothing. */
  private async releaseServing(hostId: string): Promise<void> {
    const left = await this.options.store.listPlacements({ hostId });
    if (left.length === 0) await this.options.registry.updateHost(hostId, { servingWorkspaceId: null });
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const result = this.chain.then(work);
    // The caller receives a failure itself; it is also logged, and the chain only orders the next decision.
    result.catch((error: unknown) => this.log(`A placement decision failed: ${message(error)}`));
    this.chain = result.then(() => undefined, () => undefined);
    return result;
  }

  private log(line: string): void {
    this.options.log?.(line);
  }
}

function expectation(placement: ComputePlacement | null): { epoch: number; phase: ComputePlacement["phase"]; hostId: string | null } | null {
  return placement === null ? null : { epoch: placement.epoch, phase: placement.phase, hostId: placement.hostId };
}

function noRoom(): ComputeRefusal {
  return new ComputeRefusal("no-room-reserved", "No room is reserved for this environment; it waits for room before it starts.");
}

function abortError(): Error {
  const error = new Error("The start was stopped while it waited for room.");
  error.name = "AbortError";
  return error;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
