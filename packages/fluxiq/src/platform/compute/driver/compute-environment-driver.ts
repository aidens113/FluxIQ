import type { Duplex } from "node:stream";
import type { EnvironmentDriver, EnvironmentDriverObservation, EnvironmentDriverSpec, EnvironmentEnrolmentTickets } from "../../environments/index.ts";
import type { ComputeFleetManager } from "../manager/index.ts";
import { computeRoomMath } from "../manager/index.ts";
import { ComputeRefusal } from "../model/index.ts";
import type { ComputeHostRegistry, ComputePlacement, ComputeProfiles } from "../model/index.ts";
import type { ComputeHostEnvironmentReport } from "../protocol/index.ts";
import type { ComputeFleetStore } from "../storage/index.ts";
import { ComputeStartTickets } from "./start-tickets.ts";
import type { ComputeDriverCapacity, ComputeDriverChannel } from "./types.ts";

export type ComputeEnvironmentDriverOptions = {
  store: ComputeFleetStore;
  registry: ComputeHostRegistry;
  manager: ComputeFleetManager;
  channel: ComputeDriverChannel;
  profiles: ComputeProfiles;
  tickets: ComputeStartTickets;
  now(): number;
  log?(line: string): void;
};

const OFFLINE = "Your compute host is offline.";

/**
 * Dedicated environments on compute hosts (design section 5, `kind: "compute"`). It keeps no handle:
 * everything is found again from `environmentId` in the compute store. A start takes the room
 * `waitForRoom` reserved (none is a refusal, never a wait), moves the epoch on, fences the profile,
 * allocates on the host, restores the saved profile and starts. A stop exports the profile, commits
 * it as the next generation under the placement's own epoch, then removes the container and volume.
 * A host that is not connected is never acted on and its environments are never started a second
 * time elsewhere.
 */
export class ComputeEnvironmentDriver implements EnvironmentDriver {
  readonly kind = "compute" as const;

  constructor(private readonly options: ComputeEnvironmentDriverOptions) {}

  async inspect(spec: EnvironmentDriverSpec): Promise<EnvironmentDriverObservation> {
    const { store } = this.options;
    if (await store.getEnvironment(spec.environmentId) === null) return "absent";
    const placement = await store.getPlacement(spec.environmentId);
    if (placement === null || placement.hostId === null || !computeRoomMath.HOLDING.has(placement.phase)) return "stopped";
    const host = await this.options.registry.getHost(placement.hostId);
    if (host === null || host.revokedAtMs !== null) {
      // Its host was removed: the placement is lost, and a desired `running` starts elsewhere from the saved profile.
      await this.options.manager.finish(placement);
      return "stopped";
    }
    // A disconnected host keeps its last known state, so a running environment is never started twice.
    if (!this.options.channel.isOnline(placement.hostId)) return "running";
    if (placement.phase === "saving") return "running";
    const report = await this.report(placement);
    if (report === null || report.epoch !== placement.epoch) return "crashed";
    return report.observation === "running" ? "running" : "crashed";
  }

  async allocate(spec: EnvironmentDriverSpec): Promise<void> {
    await this.options.store.ensureEnvironment({ ...spec, epoch: 0, createdAtMs: this.options.now() });
  }

  async start(spec: EnvironmentDriverSpec, enrolment?: EnvironmentEnrolmentTickets): Promise<void> {
    const { manager } = this.options;
    const held = await this.options.store.getPlacement(spec.environmentId);
    if (held !== null && held.hostId !== null && held.phase !== "reserved" && computeRoomMath.HOLDING.has(held.phase)) {
      if (await this.restartInPlace(held, enrolment)) return;
    }
    const reserved = await this.options.store.getPlacement(spec.environmentId);
    if ((reserved === null || reserved.phase !== "reserved") && !await manager.reserveNow(spec)) {
      throw new ComputeRefusal("no-room-reserved", "No room is reserved for this environment; it waits for room before it starts.");
    }
    const placement = await manager.takeReservation(spec);
    const hostId = placement.hostId as string;
    await this.options.profiles.fence(spec.workspaceId, spec.environmentId, placement.epoch);
    const close = this.options.tickets.begin(spec.environmentId, placement.epoch, enrolment ?? refusingTickets());
    const abort = new AbortController();
    try {
      await this.options.channel.call(hostId, "environment.allocate", { environmentId: spec.environmentId, epoch: placement.epoch, limits: placement.limits });
      const restored = await this.options.profiles.restore({ workspaceId: spec.workspaceId, environmentId: spec.environmentId, signal: abort.signal });
      if (restored !== undefined) {
        await this.options.channel.importProfile(hostId, { environmentId: spec.environmentId, epoch: placement.epoch, maxBytes: placement.limits.diskBytes }, restored.source);
      }
      await this.options.channel.call(hostId, "environment.start", { environmentId: spec.environmentId, epoch: placement.epoch });
      if (!await manager.movePhase(placement, "running")) throw new ComputeRefusal("not-allowed", "The environment's placement changed while it started.");
      await this.activity(hostId, "start", `Started environment ${spec.environmentId}.`, true);
    } catch (error) {
      abort.abort();
      await this.failedStart(placement, error);
    } finally {
      close();
    }
  }

  async stop(spec: EnvironmentDriverSpec): Promise<void> {
    const { manager } = this.options;
    const placement = await this.options.store.getPlacement(spec.environmentId);
    if (placement === null) return;
    if (placement.hostId === null || placement.phase === "waiting" || placement.phase === "reserved" || placement.phase === "lost") {
      await manager.finish(placement);
      return;
    }
    const hostId = placement.hostId;
    if (!this.options.channel.isOnline(hostId)) {
      if (placement.phase === "saving" && await this.savedAt(placement)) {
        // The profile of this epoch is already committed; the host's copy is released, unsaved, when it is back.
        await this.options.store.recordStaleCopy({ hostId, environmentId: placement.environmentId, epoch: placement.epoch, sinceMs: this.options.now() });
        await manager.finish(placement);
        return;
      }
      throw new ComputeRefusal("host-offline", OFFLINE);
    }
    const saving = placement.phase === "saving" ? placement : { ...placement, phase: "saving" as const };
    if (placement.phase !== "saving" && !await manager.movePhase(placement, "saving")) throw new ComputeRefusal("not-allowed", "The environment's placement changed while it stopped.");
    const report = await this.report(saving);
    if (report !== null && report.epoch === saving.epoch) {
      if (report.observation === "running") await this.options.channel.call(hostId, "environment.stop", { environmentId: spec.environmentId, epoch: saving.epoch });
      if (!await this.savedAt(saving)) await this.saveProfile(saving);
    }
    await this.options.channel.call(hostId, "environment.release", { environmentId: spec.environmentId, epoch: report === null ? null : report.epoch });
    await manager.finish(saving);
    await this.activity(hostId, "stop", `Stopped environment ${spec.environmentId}; its profile was saved and the host keeps nothing of it.`, true);
  }

  async release(spec: EnvironmentDriverSpec): Promise<void> {
    const placement = await this.options.store.getPlacement(spec.environmentId);
    if (placement !== null && placement.hostId !== null && computeRoomMath.HOLDING.has(placement.phase)) {
      const host = await this.options.registry.getHost(placement.hostId);
      if (host !== null && host.revokedAtMs === null) {
        if (!this.options.channel.isOnline(placement.hostId)) throw new ComputeRefusal("host-offline", OFFLINE);
        await this.options.channel.call(placement.hostId, "environment.release", { environmentId: spec.environmentId, epoch: null });
      }
    }
    if (placement !== null) await this.options.manager.finish(placement);
    await this.options.profiles.remove(spec.workspaceId, spec.environmentId);
    await this.options.store.removeEnvironment(spec.environmentId);
  }

  /**
   * Before a workspace's profiles are purged: every one of its environments is fenced at a new epoch,
   * so no save still in flight can commit, released on its host (or left as a stale copy the
   * reconciler releases, unsaved, when an offline host is back), and unplaced. Only then are the
   * workspace's profile key and archives erased.
   */
  async purgeWorkspace(workspaceId: string): Promise<void> {
    for (const placement of await this.options.store.listPlacements({ workspaceId })) {
      const epoch = await this.options.store.nextEpoch(placement.environmentId) ?? placement.epoch + 1;
      await this.options.profiles.fence(workspaceId, placement.environmentId, epoch);
      await this.releaseCopy(placement);
      await this.options.manager.finish(placement);
    }
    await this.options.profiles.purgeWorkspace(workspaceId);
  }

  /**
   * A host was revoked (M1): each environment placed on it is marked lost under its own epoch, so the
   * controller starts it elsewhere from its saved profile; the host's copies are released if it ever
   * returns. Answers the environments it held.
   */
  async hostRevoked(hostId: string): Promise<string[]> {
    const lost: string[] = [];
    for (const placement of await this.options.store.listPlacements({ hostId })) {
      if (placement.phase === "waiting" || placement.phase === "lost") continue;
      await this.options.store.recordStaleCopy({ hostId, environmentId: placement.environmentId, epoch: placement.epoch, sinceMs: this.options.now() });
      await this.options.manager.movePhase(placement, "lost");
      lost.push(placement.environmentId);
    }
    return lost;
  }

  /** A compute host is never dialled: its viewer comes over the host's own outbound connection. */
  viewerAddress(): undefined {
    return undefined;
  }

  /** Opens the environment's viewer stream on its connected host; undefined when it runs nowhere reachable. */
  async openViewerStream(environmentId: string, signal: AbortSignal): Promise<Duplex | undefined> {
    const placement = await this.options.store.getPlacement(environmentId);
    if (placement === null || placement.hostId === null || placement.phase !== "running" || !this.options.channel.isOnline(placement.hostId)) return undefined;
    if (signal.aborted) return undefined;
    const stream = await this.options.channel.openViewer(placement.hostId, { environmentId, epoch: placement.epoch });
    const close = (): void => {
      stream.destroy();
    };
    signal.addEventListener("abort", close, { once: true });
    stream.once("close", () => signal.removeEventListener("abort", close));
    return stream;
  }

  async capacity(): Promise<ComputeDriverCapacity> {
    const { manager } = this.options;
    const snapshot = await manager.snapshot();
    const limits = manager.standardLimits;
    const pools = new Map(snapshot.pools.map((pool) => [pool.poolId, pool]));
    const sum = { total: room(), reserved: room(), free: room() };
    for (const host of snapshot.hosts) {
      const pool = pools.get(host.poolId);
      if (pool === undefined || !manager.placeable(host, pool)) continue;
      const total = computeRoomMath.hostTotal(host, pool);
      const held = computeRoomMath.held(host.hostId, snapshot.placements);
      const free = computeRoomMath.less(total, held);
      add(sum.total, total, computeRoomMath.slots(limits, total));
      add(sum.reserved, held, snapshot.placements.filter((placement) => placement.hostId === host.hostId && computeRoomMath.HOLDING.has(placement.phase)).length);
      add(sum.free, free, computeRoomMath.slots(limits, free));
    }
    return sum;
  }

  /** A crashed or stopped container of this very start is started again where it is, keeping its volume. */
  private async restartInPlace(placement: ComputePlacement, enrolment: EnvironmentEnrolmentTickets | undefined): Promise<boolean> {
    const hostId = placement.hostId as string;
    if (!this.options.channel.isOnline(hostId)) throw new ComputeRefusal("host-offline", OFFLINE);
    const report = await this.report(placement);
    if (report !== null && report.epoch === placement.epoch && report.observation !== "absent" && report.observation !== "partial") {
      if (report.observation !== "running") {
        const close = this.options.tickets.begin(placement.environmentId, placement.epoch, enrolment ?? refusingTickets());
        try {
          await this.options.channel.call(hostId, "environment.start", { environmentId: placement.environmentId, epoch: placement.epoch });
        } finally {
          close();
        }
      }
      if (placement.phase !== "running") await this.options.manager.movePhase(placement, "running");
      return true;
    }
    // The container is gone, or the host holds another start's copy: release it and start from the saved profile.
    await this.options.channel.call(hostId, "environment.release", { environmentId: placement.environmentId, epoch: null });
    await this.options.manager.finish(placement);
    return false;
  }

  /** A failed start removes what it made on the host (a partial import leaves bytes in the volume) and keeps the saved profile. */
  private async failedStart(placement: ComputePlacement, error: unknown): Promise<never> {
    const hostId = placement.hostId as string;
    await this.activity(hostId, "start", `Starting environment ${placement.environmentId} failed: ${message(error)}`, false);
    try {
      if (this.options.channel.isOnline(hostId)) await this.options.channel.call(hostId, "environment.release", { environmentId: placement.environmentId, epoch: placement.epoch });
      else await this.options.store.recordStaleCopy({ hostId, environmentId: placement.environmentId, epoch: placement.epoch, sinceMs: this.options.now() });
    } catch (cleanup) {
      await this.options.manager.finish(placement);
      throw new AggregateError([error, cleanup], `Environment ${placement.environmentId} failed to start and its host copy was not released.`);
    }
    await this.options.manager.finish(placement);
    throw error;
  }

  private async saveProfile(placement: ComputePlacement): Promise<void> {
    const hostId = placement.hostId as string;
    const args = { environmentId: placement.environmentId, epoch: placement.epoch, maxBytes: placement.limits.diskBytes };
    const { stream, result } = await this.options.channel.exportProfile(hostId, args);
    const base = (await this.options.profiles.current(placement.environmentId))?.generation ?? 0;
    const saving = this.options.profiles.save({ workspaceId: placement.workspaceId, environmentId: placement.environmentId, epoch: placement.epoch, baseGeneration: base, source: stream, maxBytes: args.maxBytes });
    const [saved] = await Promise.all([saving, result]);
    this.log(`Saved the profile of ${placement.environmentId} as generation ${saved.generation}.`);
  }

  /** Releases whatever copy a placement left on its host, or records it as stale while the host is away. */
  private async releaseCopy(placement: ComputePlacement): Promise<void> {
    if (placement.hostId === null || placement.phase === "waiting") return;
    if (this.options.channel.isOnline(placement.hostId)) {
      await this.options.channel.call(placement.hostId, "environment.release", { environmentId: placement.environmentId, epoch: null });
      return;
    }
    await this.options.store.recordStaleCopy({ hostId: placement.hostId, environmentId: placement.environmentId, epoch: placement.epoch, sinceMs: this.options.now() });
  }

  /** Whether a profile was committed under this placement's epoch. */
  private async savedAt(placement: ComputePlacement): Promise<boolean> {
    return (await this.options.profiles.current(placement.environmentId))?.epoch === placement.epoch;
  }

  private async report(placement: ComputePlacement): Promise<ComputeHostEnvironmentReport | null> {
    const { report } = await this.options.channel.call(placement.hostId as string, "environment.inspect", { environmentId: placement.environmentId });
    return report;
  }

  private async activity(hostId: string, kind: string, detail: string, ok: boolean): Promise<void> {
    await this.options.registry.recordActivity({ hostId, atMs: this.options.now(), kind, detail, ok });
  }

  private log(line: string): void {
    this.options.log?.(line);
  }
}

function room(): { memoryBytes: number; cpus: number; diskBytes: number; environments: number } {
  return { memoryBytes: 0, cpus: 0, diskBytes: 0, environments: 0 };
}

function add(target: { memoryBytes: number; cpus: number; diskBytes: number; environments: number }, value: { memoryBytes: number; cpus: number; diskBytes: number }, environments: number): void {
  target.memoryBytes += value.memoryBytes;
  target.cpus = Math.round((target.cpus + value.cpus) * 1000) / 1000;
  target.diskBytes += value.diskBytes;
  target.environments += environments;
}

/** Without the controller's enrolment port nothing enrols: the host's ticket request is refused. */
function refusingTickets(): EnvironmentEnrolmentTickets {
  return {
    takeEnrolmentTicket: () => {
      throw new ComputeRefusal("not-allowed", "This server enrols no environment clients.");
    }
  };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
