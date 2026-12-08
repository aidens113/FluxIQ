import { appRouteIamContract } from "../../../../../../../../lib/app-route-iam";
import { updateHost, withComputeRoute } from "../../../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UPDATE = appRouteIamContract("POST", "/api/platform/v1/compute/hosts/[hostId]/update");

/** Asks the host to update its agent. */
export async function POST(request: Request, context: { params: Promise<{ hostId: string }> }): Promise<Response> {
  const { hostId } = await context.params;
  return withComputeRoute(request, UPDATE, (deps) => updateHost(deps, hostId));
}
