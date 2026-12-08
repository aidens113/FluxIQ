import { appRouteIamContract } from "../../../../../../../lib/app-route-iam";
import { removeHost, withComputeRoute } from "../../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REMOVE = appRouteIamContract("DELETE", "/api/platform/v1/compute/hosts/[hostId]");

/** Removes a compute host; its credential ends at once. Needs an Idempotency-Key. */
export async function DELETE(request: Request, context: { params: Promise<{ hostId: string }> }): Promise<Response> {
  const { hostId } = await context.params;
  return withComputeRoute(request, REMOVE, (deps) => removeHost(deps, hostId));
}
