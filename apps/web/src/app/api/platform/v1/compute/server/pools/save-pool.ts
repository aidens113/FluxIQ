import { createHash } from "node:crypto";
import { answer, refused } from "../answer";
import { invalid } from "../invalid";
import { readPool } from "./read-pool";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

/**
 * Creates or changes a pool. The route decided IAM for the kind the body claims; here the pool is saved only as
 * that kind, so a body cannot turn a provisioned pool into an enrolled one to change it with a lesser right,
 * and a pool from the server file is read-only.
 */
export async function savePool(deps: ComputeRouteDeps, body: Record<string, unknown>): Promise<ComputeRouteAnswer> {
  const read = readPool(body, poolIdOf(deps.operationId));
  if (!read.ok) return invalid(read.error);
  const existing = (await deps.service.listPools(deps.scope)).find((pool) => pool.poolId === read.pool.poolId);
  if (existing?.source === "file") return refused(409, "compute.pool_from_file", "That pool comes from the server's file. Change it there.");
  if (existing !== undefined && existing.kind !== read.pool.kind) return refused(409, "compute.pool_kind", "A pool cannot change between enrolled and provisioned. Make a new pool.");
  return answer({ pool: await deps.service.savePool(deps.scope, read.pool, deps.operationId) });
}

/** The id of a pool made by this operation: the same operation is the same pool, so a retried create adds no second one. */
function poolIdOf(operationId: string): string {
  return `p-${createHash("sha256").update(operationId).digest("hex")}`;
}
