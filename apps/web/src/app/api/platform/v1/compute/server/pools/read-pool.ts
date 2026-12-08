import type { ComputePool, ComputePoolMachines, ComputeResources } from "fluxiq/platform";
import { isId } from "../is-id";

export type PoolInput = Omit<ComputePool, "source" | "owner">;
export type PoolRead = { ok: true; pool: PoolInput } | { ok: false; error: string };

const WHOLE = (value: unknown, max: number): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max;
const AMOUNT = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const RANGE = /^[0-9a-fA-F:.]{2,45}\/[0-9]{1,3}$/u;

function readReserve(value: unknown): ComputeResources | null {
  if (typeof value !== "object" || value === null) return null;
  const { memoryBytes, cpus, diskBytes } = value as Record<string, unknown>;
  return AMOUNT(memoryBytes) && AMOUNT(cpus) && AMOUNT(diskBytes) ? { memoryBytes, cpus, diskBytes } : null;
}

function readMachines(value: unknown): ComputePoolMachines | null {
  if (typeof value !== "object" || value === null) return null;
  const { provider, cloudAccountId, region, machineType, diskBytes, whenUnneeded } = value as Record<string, unknown>;
  if ((provider !== "aws" && provider !== "gcp" && provider !== "azure") || !isId(cloudAccountId) || typeof region !== "string" || !/^[a-z0-9-]{2,40}$/u.test(region)) return null;
  if (typeof machineType !== "string" || !/^[A-Za-z0-9._-]{1,80}$/u.test(machineType) || !AMOUNT(diskBytes) || diskBytes <= 0) return null;
  if (whenUnneeded !== "stop" && whenUnneeded !== "delete") return null;
  return { provider, cloudAccountId, region, machineType, diskBytes, whenUnneeded };
}

/** A pool from a request body, validated field by field; `poolId` is the id to use when the body names none. */
export function readPool(body: Record<string, unknown>, fallbackPoolId: string): PoolRead {
  const poolId = body.poolId === undefined ? fallbackPoolId : body.poolId;
  if (!isId(poolId)) return { ok: false, error: "The pool's id is not valid." };
  if (typeof body.name !== "string" || body.name.trim().length < 1 || body.name.length > 80) return { ok: false, error: "Give the pool a name of up to 80 characters." };
  if (body.kind !== "enrolled" && body.kind !== "provisioned") return { ok: false, error: "Choose the pool's kind: enrolled or provisioned." };
  const machines = body.kind === "provisioned" ? readMachines(body.machines) : null;
  if (body.kind === "provisioned" && machines === null) return { ok: false, error: "A provisioned pool needs its cloud account, region, machine type, disk size and what to do when unneeded." };
  if (body.kind === "enrolled" && body.machines !== undefined && body.machines !== null) return { ok: false, error: "An enrolled pool has no machines to make." };
  if (!WHOLE(body.min, 10_000) || !WHOLE(body.max, 10_000) || body.max < body.min) return { ok: false, error: "The pool's minimum and maximum are whole numbers, the maximum no smaller than the minimum." };
  if (!WHOLE(body.headroom, 10_000) || !WHOLE(body.quietPeriodMinutes, 24 * 60)) return { ok: false, error: "Headroom is a whole number and the quiet period is up to a day, in minutes." };
  if (body.tenancy !== "one-workspace-per-host" && body.tenancy !== "shared") return { ok: false, error: "Choose the tenancy: one-workspace-per-host or shared." };
  const hostReserve = readReserve(body.hostReserve);
  if (hostReserve === null) return { ok: false, error: "The host reserve needs memoryBytes, cpus and diskBytes." };
  const ranges = body.allowPrivateRanges ?? [];
  if (!Array.isArray(ranges) || ranges.length > 32 || !ranges.every((range) => typeof range === "string" && RANGE.test(range))) return { ok: false, error: "Private ranges are up to 32 CIDR ranges such as 10.0.0.0/8." };
  return { ok: true, pool: { poolId, name: body.name.trim(), kind: body.kind, machines, min: body.min, max: body.max, headroom: body.headroom, quietPeriodMinutes: body.quietPeriodMinutes, tenancy: body.tenancy, hostReserve, allowPrivateRanges: ranges as string[] } };
}
