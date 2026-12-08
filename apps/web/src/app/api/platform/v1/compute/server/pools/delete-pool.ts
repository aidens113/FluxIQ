import { answer, refused } from "../answer";
import { invalid } from "../invalid";
import { isId } from "../is-id";
import { poolClaim } from "./pool-claim";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

/** Deletes a pool. The route decided IAM for the kind the query claims (`?kind=`); a pool of the other kind is refused as one the caller has no right to. */
export async function deletePool(deps: ComputeRouteDeps, poolId: string, claim: string | null): Promise<ComputeRouteAnswer> {
  if (!isId(poolId)) return invalid("Name the pool.");
  const pool = (await deps.service.listPools(deps.scope)).find((item) => item.poolId === poolId);
  if (pool === undefined) return refused(404, "compute.not_found", "No such pool.");
  if (pool.source === "file") return refused(409, "compute.pool_from_file", "That pool comes from the server's file. Change it there.");
  if (pool.kind !== poolClaim(claim)) return refused(403, "forbidden", "That pool is managed with a different right.");
  await deps.service.deletePool(deps.scope, poolId, deps.operationId);
  return answer({});
}
