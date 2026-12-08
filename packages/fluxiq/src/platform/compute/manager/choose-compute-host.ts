import type { ComputeHost, ComputePlacement, ComputePool, ComputeResources } from "../model/index.ts";
import { computeRoomMath } from "./room-math.ts";
import { hostTakesWorkspace } from "./host-takes-workspace.ts";

/**
 * Placement (design section 7): the first pool in the workspace's order that has a host with room,
 * and within it best fit, the host with the least free memory that still fits, so busy hosts fill
 * and others can empty. Candidates are the hosts `placeable` admits (online, not draining, attested)
 * that honour tenancy. Null when nothing fits now.
 */
export function chooseComputeHost(input: {
  pools: readonly ComputePool[];
  hosts: readonly ComputeHost[];
  placements: readonly ComputePlacement[];
  limits: ComputeResources;
  workspaceId: string;
  placeable(host: ComputeHost): boolean;
}): { host: ComputeHost; pool: ComputePool } | null {
  for (const pool of input.pools) {
    let best: { host: ComputeHost; freeMemory: number } | null = null;
    for (const host of input.hosts) {
      if (host.poolId !== pool.poolId || !input.placeable(host) || !hostTakesWorkspace(host, pool, input.placements, input.workspaceId)) continue;
      const free = computeRoomMath.less(computeRoomMath.hostTotal(host, pool), computeRoomMath.held(host.hostId, input.placements));
      if (!computeRoomMath.fits(input.limits, free)) continue;
      if (best === null || free.memoryBytes < best.freeMemory || (free.memoryBytes === best.freeMemory && host.hostId < best.host.hostId)) best = { host, freeMemory: free.memoryBytes };
    }
    if (best !== null) return { host: best.host, pool };
  }
  return null;
}
