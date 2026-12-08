import { randomBytes } from "node:crypto";
import type { ComputeHost, ComputeHostRegistry, ComputeMachineOperation, ComputePool, ComputeResources } from "../model/index.ts";
import type { ComputeFleetStore } from "../storage/index.ts";
import type { ComputeFleetManager, ComputeFleetSnapshot } from "./fleet-manager.ts";
import { computeRoomMath } from "./room-math.ts";
import type { ComputeMachineAccount, ComputeMachineProvider, ComputeMachineProviders } from "./types.ts";

export type ComputeFleetScalerOptions = {
  manager: ComputeFleetManager;
  store: ComputeFleetStore;
  registry: ComputeHostRegistry;
  providers: ComputeMachineProviders;
  /** The verified cloud account a pool grows in, or null when it is missing or unverified. */
  account(cloudAccountId: string): Promise<ComputeMachineAccount | null>;
  /** Mints a single-use enrolment token for one machine Core creates; its join must then be attested (M2). */
  mintJoinToken(input: { poolId: string; operationId: string }): Promise<{ tokenId: string; token: string; expiresAtMs: number }>;
  revokeToken(tokenId: string): Promise<void>;
  /** The tags every machine Core creates carries: this install, the manager and the operation's MAC (L3). */
  machineTags(operationId: string): Record<string, string>;
  /** The signed agent image reference machines boot; null leaves growth off with a plain reason. */
  agentImage: string | null;
  /** How long a minted join token lasts: a machine that has not joined by then is not counted as booting. */
  joinTokenMs: number;
  /** Tells a connected host it drains (or no longer does); the record is the manager's truth either way. */
  tellDrain(hostId: string, draining: boolean): Promise<void>;
  /** Removes a host whose machine was deleted (revokes it). */
  removeHost(hostId: string): Promise<void>;
  now(): number;
  log?(line: string): void;
};

type PoolState = {
  pool: ComputePool;
  provider: ComputeMachineProvider;
  account: ComputeMachineAccount;
  hosts: ComputeHost[];
  operations: ComputeMachineOperation[];
  perHost: number;
};

/**
 * Scaling for pools Core can create machines in (design section 7). When demand (waiting starts plus
 * headroom) exceeds supply (free room on hosts taking work, plus machines still booting), it undrains
 * draining hosts first, then starts stopped machines, then creates as many machines as the shortfall
 * needs, all at once, within the pool's maximum and the provider's quota. Each create records its
 * operation before the provider is called, so a crash replays the same operation. When a whole host of
 * room has been spare for the pool's quiet period and the pool is above its minimum, the emptiest host
 * drains; once empty it is stopped or deleted. Running environments are never interrupted.
 */
export class ComputeFleetScaler {
  private readonly quietSince = new Map<string, number>();
  private readonly roomCache = new Map<string, ComputeResources>();

  constructor(private readonly options: ComputeFleetScalerOptions) {}

  /** One pass over every pool Core can grow; each pool's failure is logged and the others still run. */
  async tick(): Promise<void> {
    const snapshot = await this.options.manager.snapshot();
    for (const pool of snapshot.pools) {
      if (pool.machines === null) continue;
      try {
        await this.scalePool(pool, snapshot);
      } catch (error) {
        this.log(`Scaling pool ${pool.poolId} failed: ${message(error)}`);
      }
    }
  }

  /** The room one machine of the pool's type gives its environments, or null when the type is unknown. */
  async machineRoom(pool: ComputePool): Promise<ComputeResources | null> {
    const machines = pool.machines;
    if (machines === null) return null;
    const cached = this.roomCache.get(pool.poolId);
    if (cached !== undefined) return cached;
    const provider = this.options.providers(machines.provider);
    const account = await this.options.account(machines.cloudAccountId);
    if (provider === null || account === null) return null;
    const type = (await provider.machineTypes(account, machines.region)).find((candidate) => candidate.id === machines.machineType);
    if (type === undefined) return null;
    const room = computeRoomMath.less({ memoryBytes: type.memoryBytes, cpus: type.cpus, diskBytes: machines.diskBytes }, pool.hostReserve);
    this.roomCache.set(pool.poolId, room);
    return room;
  }

  private async scalePool(pool: ComputePool, snapshot: ComputeFleetSnapshot): Promise<void> {
    const state = await this.poolState(pool, snapshot);
    if (state === null) {
      this.options.manager.setGrowing(pool.poolId, false);
      return;
    }
    const limits = this.options.manager.standardLimits;
    const placeable = state.hosts.filter((host) => this.options.manager.placeable(host, pool));
    const freeSlots = placeable.reduce((sum, host) => sum + this.freeSlots(host, pool, snapshot), 0);
    const booting = this.booting(state);
    const waiting = snapshot.placements.filter((placement) => placement.poolId === pool.poolId && placement.phase === "waiting").length;
    const need = waiting + pool.headroom;
    const have = freeSlots + booting.length * state.perHost;
    if (need > have) {
      this.quietSince.delete(pool.poolId);
      const growing = await this.grow(state, snapshot, need - have, booting.length);
      this.options.manager.setGrowing(pool.poolId, waiting > 0 && (growing || booting.length > 0));
    } else {
      this.options.manager.setGrowing(pool.poolId, waiting > 0 && booting.length > 0);
      await this.maybeShrink(state, snapshot, freeSlots - need, limits);
    }
    await this.retireEmpty(state, snapshot);
  }

  private async poolState(pool: ComputePool, snapshot: ComputeFleetSnapshot): Promise<PoolState | null> {
    const machines = pool.machines;
    if (machines === null) return null;
    const provider = this.options.providers(machines.provider);
    const account = await this.options.account(machines.cloudAccountId);
    if (provider === null || account === null) {
      this.log(`Pool ${pool.poolId} cannot grow: its cloud account is not connected and verified.`);
      return null;
    }
    const room = await this.machineRoom(pool);
    const perHost = room === null ? 0 : computeRoomMath.slots(this.options.manager.standardLimits, room);
    if (perHost === 0) {
      this.log(`Pool ${pool.poolId} cannot grow: one ${machines.machineType} machine has no room for an environment.`);
      return null;
    }
    return {
      pool,
      provider,
      account,
      hosts: snapshot.hosts.filter((host) => host.poolId === pool.poolId),
      operations: await this.options.store.listMachineOperations({ poolId: pool.poolId }),
      perHost
    };
  }

  /** Creates made recently whose machine has not joined yet. */
  private booting(state: PoolState): ComputeMachineOperation[] {
    const joined = new Set(state.hosts.map((host) => host.machineId).filter((id): id is string => id !== null));
    const now = this.options.now();
    return state.operations.filter((operation) => operation.kind === "create" && operation.state !== "failed"
      && (operation.machineId === null || !joined.has(operation.machineId))
      && operation.createdAtMs + this.options.joinTokenMs > now);
  }

  private async grow(state: PoolState, snapshot: ComputeFleetSnapshot, shortfall: number, bootingCount: number): Promise<boolean> {
    let left = shortfall;
    let acted = false;
    // 1. Undrain draining hosts: cheaper than any machine.
    for (const host of state.hosts.filter((candidate) => candidate.draining && candidate.connection === "online")) {
      if (left <= 0) break;
      await this.options.registry.updateHost(host.hostId, { draining: false });
      await this.options.tellDrain(host.hostId, false);
      await this.activity(host.hostId, "undrained", "Demand came back, so the host takes new environments again.");
      left -= this.freeSlots({ ...host, draining: false }, state.pool, snapshot);
      acted = true;
    }
    // 2. Start stopped machines.
    for (const host of state.hosts.filter((candidate) => this.stopped(candidate, state.operations))) {
      if (left <= 0) break;
      await this.machineCall(state, "start", host);
      left -= state.perHost;
      acted = true;
    }
    if (left <= 0) return acted;
    // 3. Create what is still short, all at once, within the pool's maximum and the provider's quota.
    const { pool } = state;
    const machines = pool.machines;
    if (machines === null) return acted;
    if (this.options.agentImage === null) {
      this.log(`Pool ${pool.poolId} cannot grow: this release names no compute host agent image.`);
      return acted;
    }
    const wanted = Math.ceil(left / state.perHost);
    const room = Math.max(0, pool.max - state.hosts.length - bootingCount);
    const quota = (await state.provider.quota(state.account, machines.region)).machinesLeft;
    const toCreate = Math.min(wanted, room, quota ?? wanted);
    for (let created = 0; created < toCreate; created += 1) await this.create(state, this.options.agentImage);
    return acted || toCreate > 0;
  }

  private async create(state: PoolState, agentImage: string): Promise<void> {
    const { pool } = state;
    const machines = pool.machines;
    if (machines === null) return;
    const operationId = `op-${randomBytes(12).toString("hex")}`;
    const minted = await this.options.mintJoinToken({ poolId: pool.poolId, operationId });
    const operation: ComputeMachineOperation = { operationId, poolId: pool.poolId, kind: "create", machineId: null, state: "intended", tokenId: minted.tokenId, createdAtMs: this.options.now(), error: null };
    await this.options.store.putMachineOperation(operation);
    try {
      const { machineId } = await state.provider.createMachine(state.account, {
        operationId,
        region: machines.region,
        machineType: machines.machineType,
        diskBytes: machines.diskBytes,
        joinToken: minted.token,
        agentImage,
        tags: this.options.machineTags(operationId)
      });
      await this.options.store.putMachineOperation({ ...operation, machineId, state: "done" });
      this.log(`Pool ${pool.poolId}: created machine ${machineId} for waiting environments.`);
      await this.linkJoined(pool.poolId, minted.tokenId, machineId);
    } catch (error) {
      await this.options.store.putMachineOperation({ ...operation, state: "failed", error: message(error) });
      await this.options.revokeToken(minted.tokenId);
      throw error;
    }
  }

  /** A machine that joined before its create returned is linked to its host now, and attested. */
  private async linkJoined(poolId: string, tokenId: string, machineId: string): Promise<void> {
    for (const host of await this.options.registry.listHosts({ poolId })) {
      if (host.tokenId !== tokenId || host.machineId !== null) continue;
      await this.options.registry.updateHost(host.hostId, { machineId });
      await this.options.manager.hostConnected(host.hostId);
    }
  }

  private async maybeShrink(state: PoolState, snapshot: ComputeFleetSnapshot, surplus: number, limits: ComputeResources): Promise<void> {
    const { pool } = state;
    const active = state.hosts.filter((host) => !host.draining && !this.stopped(host, state.operations));
    if (surplus < state.perHost || active.length <= pool.min) {
      this.quietSince.delete(pool.poolId);
      return;
    }
    const now = this.options.now();
    const since = this.quietSince.get(pool.poolId) ?? now;
    this.quietSince.set(pool.poolId, since);
    if (now - since < pool.quietPeriodMinutes * 60_000) return;
    const candidates = active.filter((host) => this.options.manager.placeable(host, pool));
    const emptiest = candidates
      .map((host) => ({ host, held: computeRoomMath.held(host.hostId, snapshot.placements) }))
      .sort((a, b) => a.held.memoryBytes - b.held.memoryBytes || a.held.cpus - b.held.cpus || a.host.hostId.localeCompare(b.host.hostId))[0];
    if (emptiest === undefined || computeRoomMath.slots(limits, computeRoomMath.less(computeRoomMath.hostTotal(emptiest.host, pool), emptiest.held)) > surplus) return;
    await this.options.registry.updateHost(emptiest.host.hostId, { draining: true });
    await this.options.tellDrain(emptiest.host.hostId, true);
    await this.activity(emptiest.host.hostId, "draining", "The pool has had more room than it needs; this host takes no new environments and stops once the ones it runs have stopped.");
    this.quietSince.delete(pool.poolId);
  }

  /** A draining host that holds nothing is stopped or deleted, as the pool says. */
  private async retireEmpty(state: PoolState, snapshot: ComputeFleetSnapshot): Promise<void> {
    const active = state.hosts.filter((host) => !host.draining && !this.stopped(host, state.operations)).length;
    if (active < state.pool.min) return;
    for (const host of state.hosts) {
      if (!host.draining || host.machineId === null || this.stopped(host, state.operations)) continue;
      if (snapshot.placements.some((placement) => placement.hostId === host.hostId)) continue;
      await this.machineCall(state, state.pool.machines?.whenUnneeded ?? "stop", host);
    }
  }

  private async machineCall(state: PoolState, kind: "start" | "stop" | "delete", host: ComputeHost): Promise<void> {
    if (host.machineId === null) return;
    const operation: ComputeMachineOperation = { operationId: `op-${randomBytes(12).toString("hex")}`, poolId: state.pool.poolId, kind, machineId: host.machineId, state: "intended", tokenId: null, createdAtMs: this.options.now(), error: null };
    await this.options.store.putMachineOperation(operation);
    try {
      if (kind === "start") await state.provider.startMachine(state.account, host.machineId, operation.operationId);
      else if (kind === "stop") await state.provider.stopMachine(state.account, host.machineId, operation.operationId);
      else await state.provider.deleteMachine(state.account, host.machineId, operation.operationId);
      await this.options.store.putMachineOperation({ ...operation, state: "done" });
    } catch (error) {
      await this.options.store.putMachineOperation({ ...operation, state: "failed", error: message(error) });
      throw error;
    }
    if (kind === "start") await this.options.registry.updateHost(host.hostId, { draining: false });
    if (kind === "delete") await this.options.removeHost(host.hostId);
    const words = { start: "Started the machine again for waiting environments.", stop: "Stopped the empty machine; it starts again when the pool needs room.", delete: "Deleted the empty machine." };
    await this.activity(host.hostId, `machine-${kind}`, words[kind]);
  }

  /** Whether the host's machine was last stopped by Core (and not started since). */
  private stopped(host: ComputeHost, operations: readonly ComputeMachineOperation[]): boolean {
    if (host.machineId === null) return false;
    const last = operations.filter((operation) => operation.machineId === host.machineId && operation.state === "done" && operation.kind !== "create")
      .sort((a, b) => a.createdAtMs - b.createdAtMs).at(-1);
    return last?.kind === "stop";
  }

  private freeSlots(host: ComputeHost, pool: ComputePool, snapshot: ComputeFleetSnapshot): number {
    const free = computeRoomMath.less(computeRoomMath.hostTotal(host, pool), computeRoomMath.held(host.hostId, snapshot.placements));
    return computeRoomMath.slots(this.options.manager.standardLimits, free);
  }

  private async activity(hostId: string, kind: string, detail: string): Promise<void> {
    await this.options.registry.recordActivity({ hostId, atMs: this.options.now(), kind, detail, ok: true });
  }

  private log(line: string): void {
    this.options.log?.(line);
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
