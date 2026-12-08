import type { ComputeHost, ComputePlacement, ComputePool } from "../model/index.ts";

/**
 * Tenancy (B7): whether `host` may take an environment of `workspaceId`. A workspace-owned pool's
 * hosts serve only that workspace. In a one-workspace-per-host pool a host serves one workspace at a
 * time: it may take this workspace only while everything it holds (reservations included) is
 * this workspace's. The decision reads the placements, never the host record's `servingWorkspaceId`,
 * which only says what the host serves for the panel. A shared pool's hosts take any of the install's
 * workspaces.
 */
export function hostTakesWorkspace(host: ComputeHost, pool: ComputePool, placements: readonly ComputePlacement[], workspaceId: string): boolean {
  if (host.poolId !== pool.poolId) return false;
  if (pool.owner.kind === "workspace" && pool.owner.workspaceId !== workspaceId) return false;
  if (pool.tenancy === "shared") return true;
  return placements.every((placement) => placement.hostId !== host.hostId || placement.workspaceId === workspaceId);
}
