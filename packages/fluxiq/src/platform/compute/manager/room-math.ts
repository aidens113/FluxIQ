import type { ComputeHost, ComputePlacement, ComputePool, ComputeResources } from "../model/index.ts";

/** Phases whose limits a host holds: reserved, starting, running and saving. */
const HOLDING = new Set<ComputePlacement["phase"]>(["reserved", "starting", "running", "saving"]);

const NONE: ComputeResources = Object.freeze({ memoryBytes: 0, cpus: 0, diskBytes: 0 });

function add(a: ComputeResources, b: ComputeResources): ComputeResources {
  return { memoryBytes: a.memoryBytes + b.memoryBytes, cpus: a.cpus + b.cpus, diskBytes: a.diskBytes + b.diskBytes };
}

/** `a` less `b`, never below zero in any unit. */
function less(a: ComputeResources, b: ComputeResources): ComputeResources {
  return { memoryBytes: Math.max(0, a.memoryBytes - b.memoryBytes), cpus: Math.max(0, roundCpus(a.cpus - b.cpus)), diskBytes: Math.max(0, a.diskBytes - b.diskBytes) };
}

function smaller(a: ComputeResources, b: ComputeResources): ComputeResources {
  return { memoryBytes: Math.min(a.memoryBytes, b.memoryBytes), cpus: Math.min(a.cpus, b.cpus), diskBytes: Math.min(a.diskBytes, b.diskBytes) };
}

/** CPUs are decimals; sums are rounded to a thousandth so 0.1 + 0.2 fits where 0.3 is free. */
function roundCpus(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Whether `limits` fits in `free` in every unit. A disk of 0 in the limits asks for none. */
function fits(limits: ComputeResources, free: ComputeResources): boolean {
  return limits.memoryBytes <= free.memoryBytes && roundCpus(limits.cpus) <= roundCpus(free.cpus) && limits.diskBytes <= free.diskBytes;
}

/**
 * What a host can give its environments: what an admin confirmed (or the machine type) when given,
 * but never more than the host now reports, less the pool's reserve for the host's own system.
 */
function hostTotal(host: ComputeHost, pool: ComputePool): ComputeResources {
  const reported = host.facts.reported;
  const ceiling = host.confirmed === null ? reported : smaller(host.confirmed, reported);
  return less(ceiling, pool.hostReserve);
}

/** The limits of every placement a host holds (reservations included), so none is counted twice. */
function held(hostId: string, placements: readonly ComputePlacement[]): ComputeResources {
  return placements.filter((placement) => placement.hostId === hostId && HOLDING.has(placement.phase)).reduce((sum, placement) => add(sum, placement.limits), NONE);
}

/** How many environments of `limits` fit in `room`, by the scarcest unit. */
function slots(limits: ComputeResources, room: ComputeResources): number {
  const per = (have: number, need: number): number => (need <= 0 ? Number.POSITIVE_INFINITY : Math.floor(roundCpus(have / need) + 1e-9));
  const count = Math.min(per(room.memoryBytes, limits.memoryBytes), per(room.cpus, limits.cpus), per(room.diskBytes, limits.diskBytes));
  return Number.isFinite(count) ? count : 0;
}

/**
 * Room arithmetic for placement, capacity and demand. A host's free room is its total (confirmed or
 * reported, whichever is less, less the pool's reserve) less the limits of what it holds.
 */
export const computeRoomMath = Object.freeze({ NONE, HOLDING, add, less, fits, hostTotal, held, slots });
