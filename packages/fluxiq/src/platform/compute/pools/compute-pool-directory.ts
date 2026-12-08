import type { ServerComputePool } from "../../server-settings/index.ts";
import type { ComputePool, ComputePoolOwner } from "../model/index.ts";
import { computePoolFromFile } from "./compute-pool-from-file.ts";
import type { ComputeInstallProfile, ComputePoolDefaults } from "./types.ts";

/** Core creates no machines in an enrolled pool: its size is the hosts people enrol. */
const ENROLLED_MACHINES = 0;

/** The pool a self-hosted or local install has without configuring any: the machines its people enrol. */
const IMPLICIT_POOL_ID = "in-house";

type PoolRecords = { listPools(): Promise<ComputePool[]>; getPool(poolId: string): Promise<ComputePool | null> };

/**
 * Every pool the install has, resolved from the settings file (read-only in the panel), the panel's
 * records in the compute store, and, on a self-hosted or local install, the implicit enrolled pool
 * "In-house servers". On FluxIQ Cloud (`service`) the install's own pools are fixed to one workspace
 * per host, whatever a record says, so tenants never share a kernel.
 */
export class ComputePoolDirectory {
  private readonly filePools: ComputePool[];

  constructor(private readonly options: { records: PoolRecords; filePools: readonly ServerComputePool[]; profile: ComputeInstallProfile; defaults: ComputePoolDefaults }) {
    this.filePools = options.filePools.map((pool) => this.settled(computePoolFromFile(pool, options.defaults)));
  }

  static get implicitPoolId(): string {
    return IMPLICIT_POOL_ID;
  }

  /** File pools, then the panel's, then the implicit pool when nothing else uses its id. */
  async list(): Promise<ComputePool[]> {
    const fileIds = new Set(this.filePools.map((pool) => pool.poolId));
    const panel = (await this.options.records.listPools()).filter((pool) => !fileIds.has(pool.poolId)).map((pool) => this.settled(pool));
    const pools = [...this.filePools, ...panel];
    const implicit = this.implicitPool();
    if (implicit !== null && !pools.some((pool) => pool.poolId === implicit.poolId)) pools.push(implicit);
    return pools;
  }

  async get(poolId: string): Promise<ComputePool | null> {
    return (await this.list()).find((pool) => pool.poolId === poolId) ?? null;
  }

  /** Whether `poolId` is a pool the panel cannot change (the file's, or the implicit one). */
  isFixed(poolId: string): boolean {
    return this.filePools.some((pool) => pool.poolId === poolId) || (this.implicitPool() !== null && poolId === IMPLICIT_POOL_ID);
  }

  /** The pools a scope manages: the install's, or one workspace's own. */
  async forScope(scope: ComputePoolOwner): Promise<ComputePool[]> {
    return (await this.list()).filter((pool) => sameOwner(pool.owner, scope));
  }

  /**
   * The order a workspace's environments are placed in: the install's pools, then the workspace's
   * own. A workspace-owned pool is never first by default (H2), and whether an environment may use it
   * is its owner's grant, decided by the manager.
   */
  async orderFor(workspaceId: string): Promise<ComputePool[]> {
    const pools = await this.list();
    return [
      ...pools.filter((pool) => pool.owner.kind === "install"),
      ...pools.filter((pool) => pool.owner.kind === "workspace" && pool.owner.workspaceId === workspaceId)
    ];
  }

  private implicitPool(): ComputePool | null {
    if (this.options.profile === "service") return null;
    const { defaults } = this.options;
    return {
      poolId: IMPLICIT_POOL_ID,
      name: "In-house servers",
      owner: { kind: "install" },
      kind: "enrolled",
      source: "file",
      machines: null,
      min: ENROLLED_MACHINES,
      max: ENROLLED_MACHINES,
      headroom: defaults.headroom,
      quietPeriodMinutes: defaults.quietPeriodMinutes,
      tenancy: "shared",
      hostReserve: { ...defaults.hostReserve },
      allowPrivateRanges: []
    };
  }

  private settled(pool: ComputePool): ComputePool {
    if (this.options.profile !== "service" || pool.owner.kind !== "install") return pool;
    return { ...pool, tenancy: "one-workspace-per-host" };
  }
}

function sameOwner(a: ComputePoolOwner, b: ComputePoolOwner): boolean {
  return a.kind === "install" ? b.kind === "install" : b.kind === "workspace" && b.workspaceId === a.workspaceId;
}
