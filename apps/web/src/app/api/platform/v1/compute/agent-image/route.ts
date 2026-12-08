import { computeHostRoutes } from "fluxiq/platform";
import { withComputeHostRoute } from "../../../../../../server/compute/channel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Which signed agent image a join runs; the join token is a bearer here and is not spent. */
export async function GET(request: Request): Promise<Response> {
  return withComputeHostRoute(request, (deps) => computeHostRoutes.agentImage(deps, request.headers.get("authorization")));
}
