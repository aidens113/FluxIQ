import { randomUUID } from "node:crypto";
import type { ComputeChannel } from "../channel/index.ts";
import type { ComputeCloudAccounts } from "../cloud-accounts/index.ts";
import { computeEnrolmentTokens } from "../credentials/index.ts";
import { computeHostContainers } from "../host/index.ts";
import { ComputeRefusal } from "../model/index.ts";
import type {
  ComputeCloudAccountStart,
  ComputeCloudAccountView,
  ComputeDemandView,
  ComputeEnrolmentToken,
  ComputeHost,
  ComputeHostActivity,
  ComputeHostRegistry,
  ComputeHostView,
  ComputeNewToken,
  ComputePool,
  ComputePoolDemand,
  ComputeProviderKind,
  ComputeResources,
  ComputeScope,
  ComputePlacement,
  ComputeService,
  ComputeTokenView
} from "../model/index.ts";
import type { ComputeSignedImage } from "../protocol/index.ts";
import type { ComputePoolDirectory } from "../pools/index.ts";
import type { ComputeFleetStore } from "../storage/index.ts";
import type { ComputeFleetManager } from "./fleet-manager.ts";
import type { ComputeFleetScaler } from "./fleet-scaler.ts";
import { computePoolDemand } from "./pool-demand.ts";
import { computeRoomMath } from "./room-math.ts";
import type { ComputeMachineProviders } from "./types.ts";

export type ComputeManagementOptions = {
  store: ComputeFleetStore;
  registry: ComputeHostRegistry;
  manager: ComputeFleetManager;
  scaler: ComputeFleetScaler;
  pools: ComputePoolDirectory;
  accounts: ComputeCloudAccounts;
  providers: ComputeMachineProviders;
  channel: Pick<ComputeChannel, "call" | "isOnline" | "revokeHost">;
  /** The public origin hosts join, shown in the join commands. */
  origin: string;
  /** The signed agent image this release runs; null when the release names none. */
  agentImage: ComputeSignedImage | null;
  /** The agent version this release ships; a host reporting another one needs an update. Null when unknown. */
  agentVersion: string | null;
  /** `compute.enrolmentTokenMinutes`. */
  enrolmentTokenMinutes: number;
  now(): number;
};

/** Ids a person or a file gives a pool: lowercase letters, digits and dashes. */
const POOL_ID = /^[a-z0-9][a-z0-9-]{0,62}$/u;

/**
 * The panel's compute management (`ComputeService`): hosts, join tokens, pools, demand and cloud
 * accounts, each for exactly the scope the route authorized. Every mutation is idempotent by its
 * `operationId`: a repeat answers the first result, and an id reused for another kind of operation is
 * refused. A join token is the one exception: it is shown once and never stored, so a repeat of its
 * operation is refused instead.
 */
export class ComputeManagement implements ComputeService {
  constructor(private readonly options: ComputeManagementOptions) {}

  async listHosts(scope: ComputeScope): Promise<ComputeHostView[]> {
    const pools = await this.options.pools.forScope(scope);
    const snapshot = await this.options.manager.snapshot();
    return snapshot.hosts.filter((host) => pools.some((pool) => pool.poolId === host.poolId)).map((host) => this.view(host, pools, snapshot.placements));
  }

  async hostActivity(scope: ComputeScope, hostId: string, page: { beforeMs?: number; limit: number }): Promise<ComputeHostActivity[]> {
    await this.ownedHost(scope, hostId);
    return this.options.registry.listActivity(hostId, page);
  }

  drainHost(scope: ComputeScope, hostId: string, draining: boolean, operationId: string): Promise<ComputeHostView> {
    return this.once(operationId, `drain:${hostId}:${draining}`, async () => {
      await this.ownedHost(scope, hostId);
      await this.options.registry.updateHost(hostId, { draining });
      if (this.options.channel.isOnline(hostId)) await this.options.channel.call(hostId, "host.drain", { draining });
      await this.activity(hostId, draining ? "draining" : "undrained", draining ? "An admin drained the host: it takes no new environments, and the ones it runs finish." : "An admin undrained the host.");
      if (!draining) await this.options.manager.reschedule();
      return this.hostView(scope, hostId);
    });
  }

  confirmHost(scope: ComputeScope, hostId: string, confirmed: ComputeResources, operationId: string): Promise<ComputeHostView> {
    return this.once(operationId, `confirm:${hostId}`, async () => {
      await this.ownedHost(scope, hostId);
      if (![confirmed.memoryBytes, confirmed.cpus, confirmed.diskBytes].every((value) => Number.isFinite(value) && value >= 0)) throw new ComputeRefusal("invalid-request", "Memory, CPUs and disk must each be zero or more.");
      await this.options.registry.updateHost(hostId, { confirmed });
      await this.activity(hostId, "confirmed", "An admin confirmed the host's room. A host may later report less, never more.");
      await this.options.manager.reschedule();
      return this.hostView(scope, hostId);
    });
  }

  updateHostAgent(scope: ComputeScope, hostId: string, operationId: string): Promise<ComputeHostView> {
    return this.once(operationId, `update:${hostId}`, async () => {
      await this.ownedHost(scope, hostId);
      const image = this.options.agentImage;
      if (image === null) throw new ComputeRefusal("image-not-signed", "This release names no signed compute host agent image.");
      if (!this.options.channel.isOnline(hostId)) throw new ComputeRefusal("host-offline", "Your compute host is offline.");
      await this.options.channel.call(hostId, "agent.update", { image });
      await this.activity(hostId, "update", "Asked the host to update its agent.");
      return this.hostView(scope, hostId);
    });
  }

  removeHost(scope: ComputeScope, hostId: string, operationId: string): Promise<void> {
    return this.once(operationId, `remove:${hostId}`, async () => {
      await this.ownedHost(scope, hostId);
      await this.options.channel.revokeHost(hostId, "An admin removed this host.");
      this.options.manager.forget(hostId);
      await this.activity(hostId, "removed", "An admin removed the host. Its environments start elsewhere from their saved profiles.");
      return null;
    }).then(() => undefined);
  }

  async createToken(scope: ComputeScope, input: { poolId: string; uses?: number; expiresInMinutes?: number; createdBy: string; operationId: string }): Promise<ComputeNewToken> {
    if (await this.options.store.getAnswer(input.operationId) !== null) {
      throw new ComputeRefusal("operation-reused", "That join token was already made and is shown only once. Make a new one.");
    }
    const pool = await this.ownedPool(scope, input.poolId);
    if (pool.kind !== "enrolled") throw new ComputeRefusal("invalid-request", "Machines join a provisioned pool only when Core creates them.");
    const uses = input.uses ?? 1;
    const minutes = input.expiresInMinutes ?? this.options.enrolmentTokenMinutes;
    if (!Number.isSafeInteger(uses) || uses < 1) throw new ComputeRefusal("invalid-request", "A token is used at least once.");
    if (!Number.isSafeInteger(minutes) || minutes < 1) throw new ComputeRefusal("invalid-request", "A token lasts at least a minute.");
    const now = this.options.now();
    const { token, digest } = computeEnrolmentTokens.mint();
    const record: ComputeEnrolmentToken = {
      tokenId: `token-${randomUUID()}`,
      digest,
      poolId: pool.poolId,
      workspaceId: pool.owner.kind === "workspace" ? pool.owner.workspaceId : null,
      usesLeft: uses,
      expiresAtMs: now + minutes * 60_000,
      createdBy: input.createdBy,
      createdAtMs: now,
      revokedAtMs: null,
      machineOperationId: null
    };
    await this.options.store.putAnswer(input.operationId, "token", { tokenId: record.tokenId });
    await this.options.registry.createToken(record);
    const origin = new URL(this.options.origin).origin;
    const command = `fluxiq compute join ${origin}`;
    const dockerCommand = this.options.agentImage === null ? command : `docker ${computeHostContainers.join(this.options.agentImage.reference, origin).join(" ")}`;
    return { tokenId: record.tokenId, token, expiresAtMs: record.expiresAtMs, usesLeft: uses, command, dockerCommand };
  }

  async listTokens(scope: ComputeScope): Promise<ComputeTokenView[]> {
    const pools = new Set((await this.options.pools.forScope(scope)).map((pool) => pool.poolId));
    const tokens = await this.options.registry.listTokens({});
    return tokens.filter((token) => pools.has(token.poolId) && token.machineOperationId === null).map(({ digest: _digest, ...view }) => view);
  }

  revokeToken(scope: ComputeScope, tokenId: string, operationId: string): Promise<void> {
    return this.once(operationId, `revoke-token:${tokenId}`, async () => {
      const pools = new Set((await this.options.pools.forScope(scope)).map((pool) => pool.poolId));
      const token = (await this.options.registry.listTokens({})).find((candidate) => candidate.tokenId === tokenId);
      if (token === undefined || !pools.has(token.poolId)) throw new ComputeRefusal("not-found", "No such join token.");
      await this.options.registry.revokeToken(tokenId, this.options.now());
      return null;
    }).then(() => undefined);
  }

  listPools(scope: ComputeScope): Promise<ComputePool[]> {
    return this.options.pools.forScope(scope);
  }

  savePool(scope: ComputeScope, pool: Omit<ComputePool, "source" | "owner">, operationId: string): Promise<ComputePool> {
    return this.once(operationId, `pool:${pool.poolId}`, async () => {
      if (this.options.pools.isFixed(pool.poolId)) throw new ComputeRefusal("pool-from-file", "This pool is set by the server's file and cannot be changed here.");
      const existing = await this.options.store.getPool(pool.poolId);
      if (existing !== null && !sameScope(existing.owner, scope)) throw new ComputeRefusal("not-found", "No such pool.");
      const saved = this.checkedPool(scope, pool);
      if (saved.machines !== null) await this.options.accounts.owned(scope, saved.machines.cloudAccountId);
      await this.options.store.putPool(saved);
      await this.options.manager.reschedule();
      return saved;
    });
  }

  deletePool(scope: ComputeScope, poolId: string, operationId: string): Promise<void> {
    return this.once(operationId, `delete-pool:${poolId}`, async () => {
      if (this.options.pools.isFixed(poolId)) throw new ComputeRefusal("pool-from-file", "This pool is set by the server's file and cannot be deleted here.");
      await this.ownedPool(scope, poolId);
      const hosts = (await this.options.registry.listHosts({ poolId })).filter((host) => host.revokedAtMs === null);
      const placements = await this.options.store.listPlacements({ poolId });
      if (hosts.length > 0 || placements.length > 0) throw new ComputeRefusal("pool-in-use", "Remove the pool's hosts, and let its environments stop, before deleting it.");
      await this.options.store.deletePool(poolId);
      return null;
    }).then(() => undefined);
  }

  async demand(scope: ComputeScope): Promise<ComputeDemandView> {
    const pools = await this.options.pools.forScope(scope);
    const snapshot = await this.options.manager.snapshot();
    const views: ComputePoolDemand[] = [];
    for (const pool of pools) {
      const hostRoom = pool.machines !== null ? await this.options.scaler.machineRoom(pool) : largestHost(pool, snapshot.hosts);
      views.push(computePoolDemand({
        pool,
        hosts: snapshot.hosts,
        placements: snapshot.placements,
        limits: this.options.manager.standardLimits,
        placeable: (host) => this.options.manager.placeable(host, pool),
        hostRoom,
        headroom: pool.headroom
      }));
    }
    return { pools: views };
  }

  listCloudAccounts(scope: ComputeScope): Promise<ComputeCloudAccountView[]> {
    return this.options.accounts.list(scope);
  }

  async startCloudAccount(scope: ComputeScope, input: { provider: ComputeProviderKind; name: string; method: "role" | "access-key"; accessKey?: { id: string; secret: string }; operationId: string }): Promise<ComputeCloudAccountStart> {
    // The answer holds no secret; a repeat answers the same connection without sealing the key twice.
    const { operationId, ...rest } = input;
    return this.once(operationId, "cloud-account", () => this.options.accounts.start(scope, rest));
  }

  verifyCloudAccount(scope: ComputeScope, cloudAccountId: string, input: { roleReference?: string; operationId: string }): Promise<ComputeCloudAccountView> {
    const { operationId, ...rest } = input;
    return this.once(operationId, `verify:${cloudAccountId}`, () => this.options.accounts.verify(scope, cloudAccountId, rest));
  }

  deleteCloudAccount(scope: ComputeScope, cloudAccountId: string, operationId: string): Promise<void> {
    return this.once(operationId, `delete-account:${cloudAccountId}`, async () => {
      await this.options.accounts.delete(scope, cloudAccountId);
      return null;
    }).then(() => undefined);
  }

  async machineTypes(scope: ComputeScope, cloudAccountId: string, region: string): Promise<{ id: string; cpus: number; memoryBytes: number }[]> {
    const account = await this.options.accounts.owned(scope, cloudAccountId);
    const provider = this.options.providers(account.provider);
    const reference = await this.options.accounts.reference(cloudAccountId);
    if (provider === null || reference === null) throw new ComputeRefusal("invalid-request", "Verify the cloud account first.");
    return provider.machineTypes(reference, region);
  }

  /** Runs `work` once per operation id; a repeat answers what the first run answered. */
  private async once<T>(operationId: string, kind: string, work: () => Promise<T>): Promise<T> {
    if (typeof operationId !== "string" || operationId === "") throw new ComputeRefusal("invalid-request", "Every change needs an operation id.");
    const recorded = await this.options.store.getAnswer(operationId);
    if (recorded !== null) {
      if (recorded.kind !== kind) throw new ComputeRefusal("operation-reused", "That operation id was used for something else.");
      return recorded.answer as T;
    }
    const answer = await work();
    const stored = await this.options.store.putAnswer(operationId, kind, answer);
    if (stored.kind !== kind) throw new ComputeRefusal("operation-reused", "That operation id was used for something else.");
    return stored.answer as T;
  }

  private checkedPool(scope: ComputeScope, pool: Omit<ComputePool, "source" | "owner">): ComputePool {
    if (!POOL_ID.test(pool.poolId)) throw new ComputeRefusal("invalid-request", "A pool id is lowercase letters, digits and dashes.");
    if (pool.name.trim().length === 0) throw new ComputeRefusal("invalid-request", "Give the pool a name.");
    if ((pool.kind === "provisioned") !== (pool.machines !== null)) throw new ComputeRefusal("invalid-request", "A provisioned pool names its machines; an enrolled pool names none.");
    for (const value of [pool.min, pool.max, pool.headroom]) if (!Number.isSafeInteger(value) || value < 0) throw new ComputeRefusal("invalid-request", "Sizes and headroom are whole numbers, zero or more.");
    if (pool.min > pool.max) throw new ComputeRefusal("invalid-request", "A pool's smallest size is at most its largest.");
    if (!Number.isSafeInteger(pool.quietPeriodMinutes) || pool.quietPeriodMinutes < 1) throw new ComputeRefusal("invalid-request", "The quiet period is at least a minute.");
    return {
      poolId: pool.poolId,
      name: pool.name.trim(),
      owner: scope,
      kind: pool.kind,
      source: "panel",
      machines: pool.machines,
      min: pool.min,
      max: pool.max,
      headroom: pool.headroom,
      quietPeriodMinutes: pool.quietPeriodMinutes,
      tenancy: pool.tenancy,
      hostReserve: pool.hostReserve,
      allowPrivateRanges: [...pool.allowPrivateRanges]
    };
  }

  private async ownedPool(scope: ComputeScope, poolId: string): Promise<ComputePool> {
    const pool = (await this.options.pools.forScope(scope)).find((candidate) => candidate.poolId === poolId);
    if (pool === undefined) throw new ComputeRefusal("not-found", "No such pool.");
    return pool;
  }

  private async ownedHost(scope: ComputeScope, hostId: string): Promise<ComputeHost> {
    const host = await this.options.registry.getHost(hostId);
    if (host === null || host.revokedAtMs !== null) throw new ComputeRefusal("not-found", "No such host.");
    await this.ownedPool(scope, host.poolId).catch((error: unknown) => {
      if (error instanceof ComputeRefusal && error.code === "not-found") throw new ComputeRefusal("not-found", "No such host.");
      throw error;
    });
    return host;
  }

  private async hostView(scope: ComputeScope, hostId: string): Promise<ComputeHostView> {
    const view = (await this.listHosts(scope)).find((candidate) => candidate.hostId === hostId);
    if (view === undefined) throw new ComputeRefusal("not-found", "No such host.");
    return view;
  }

  private view(host: ComputeHost, pools: readonly ComputePool[], placements: readonly ComputePlacement[]): ComputeHostView {
    const pool = pools.find((candidate) => candidate.poolId === host.poolId);
    const held = placements.filter((placement) => placement.hostId === host.hostId);
    const release = this.options.agentVersion;
    return {
      hostId: host.hostId,
      poolId: host.poolId,
      installId: host.installId,
      origin: host.origin,
      facts: host.facts,
      confirmed: host.confirmed,
      connection: this.options.channel.isOnline(host.hostId) ? "online" : host.connection,
      draining: host.draining,
      suspectReason: host.suspectReason,
      revokedAtMs: host.revokedAtMs,
      servingWorkspaceId: host.servingWorkspaceId,
      machineId: host.machineId,
      joinedFrom: host.joinedFrom,
      joinedAtMs: host.joinedAtMs,
      lastSeenAtMs: host.lastSeenAtMs,
      poolName: pool?.name ?? host.poolId,
      inUse: computeRoomMath.held(host.hostId, placements),
      environmentIds: held.map((placement) => placement.environmentId),
      needsUpdate: release !== null && host.facts.agentVersion !== release
    };
  }

  private async activity(hostId: string, kind: string, detail: string): Promise<void> {
    await this.options.registry.recordActivity({ hostId, atMs: this.options.now(), kind, detail, ok: true });
  }
}

function sameScope(a: ComputeScope, b: ComputeScope): boolean {
  return a.kind === "install" ? b.kind === "install" : b.kind === "workspace" && b.workspaceId === a.workspaceId;
}

/** For an enrolled pool, the room of its largest host: what one more like it would add. */
function largestHost(pool: ComputePool, hosts: readonly ComputeHost[]): ComputeResources | null {
  const totals = hosts.filter((host) => host.poolId === pool.poolId).map((host) => computeRoomMath.hostTotal(host, pool));
  return totals.sort((a, b) => b.memoryBytes - a.memoryBytes)[0] ?? null;
}
