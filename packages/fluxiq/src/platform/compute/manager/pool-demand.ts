import type { ComputeHost, ComputePlacement, ComputePool, ComputePoolDemand, ComputeResources } from "../model/index.ts";
import { computeRoomMath } from "./room-math.ts";

/**
 * Demand and supply for one pool (design section 7). Running and starting count what the pool's hosts
 * hold; waiting counts starts queued toward this pool. The waiting starts are placed, in a simulation,
 * onto the free room of the hosts that take placements now, and what is left over is the number of
 * hosts of `hostRoom` (the machine type's room, or the pool's largest host) that would run everything.
 * `growable` pools grow by themselves; for the others the answer is what a person should add.
 */
export function computePoolDemand(input: {
  pool: ComputePool;
  hosts: readonly ComputeHost[];
  placements: readonly ComputePlacement[];
  limits: ComputeResources;
  placeable(host: ComputeHost): boolean;
  /** The room one more host of this pool would add, or null when no host size is known yet. */
  hostRoom: ComputeResources | null;
  /** Spare room to keep, in environments; only a pool Core can grow keeps it. */
  headroom: number;
}): ComputePoolDemand {
  const { pool, limits } = input;
  const hosts = input.hosts.filter((host) => host.poolId === pool.poolId && host.revokedAtMs === null);
  const own = input.placements.filter((placement) => placement.poolId === pool.poolId);
  const running = own.filter((placement) => placement.hostId !== null && (placement.phase === "running" || placement.phase === "saving")).length;
  const starting = own.filter((placement) => placement.hostId !== null && (placement.phase === "reserved" || placement.phase === "starting")).length;
  const waiting = own.filter((placement) => placement.phase === "waiting").length;
  const online = hosts.filter((host) => input.placeable(host));
  const freeSlots = online.reduce((sum, host) => sum + computeRoomMath.slots(limits, computeRoomMath.less(computeRoomMath.hostTotal(host, pool), computeRoomMath.held(host.hostId, input.placements))), 0);
  const growable = pool.machines !== null;
  const wanted = Math.max(0, waiting + (growable ? input.headroom : 0) - freeSlots);
  const perHost = input.hostRoom === null ? 0 : computeRoomMath.slots(limits, input.hostRoom);
  const hostsWanted = wanted === 0 ? 0 : perHost === 0 ? 1 : Math.ceil(wanted / perHost);
  return {
    poolId: pool.poolId,
    running,
    starting,
    waiting,
    hosts: hosts.length,
    hostsOnline: online.length,
    hostsWanted,
    message: demandMessage({ pool, hostsWanted, hostCount: hosts.length, online: online.length, waiting })
  };
}

function demandMessage(input: { pool: ComputePool; hostsWanted: number; hostCount: number; online: number; waiting: number }): string | null {
  const { pool, hostsWanted } = input;
  if (pool.machines !== null) {
    if (input.waiting > 0 && input.hostCount >= pool.max) return `This pool is at its largest size (${pool.max} ${pool.max === 1 ? "host" : "hosts"}), so new environments wait for room.`;
    return null;
  }
  if (input.online === 0) return "Add a compute host to run environments.";
  if (hostsWanted === 0) return null;
  return `Add ${hostsWanted} more compute ${hostsWanted === 1 ? "host" : "hosts"} to run everything without waiting.`;
}
