import { appRouteIamContract } from "../../../../../../../lib/app-route-iam";
import { deletePool, poolClaim, withComputeRoute } from "../../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PATH = "/api/platform/v1/compute/pools/[poolId]";

/** Deletes a pool that holds nothing. `?kind=provisioned` for a provisioned pool; decided by the kind claimed and refused if the pool is of the other. */
export async function DELETE(request: Request, context: { params: Promise<{ poolId: string }> }): Promise<Response> {
  const { poolId } = await context.params;
  const claim = new URL(request.url).searchParams.get("kind");
  return withComputeRoute(request, appRouteIamContract("DELETE", PATH, poolClaim(claim)), (deps) => deletePool(deps, poolId, claim));
}
