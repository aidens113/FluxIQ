import { computeHostRoutes } from "fluxiq/platform";
import { withComputeHostRoute } from "../../../../../../server/compute/channel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A stateless challenge for a compute host to sign, and this install's id. */
export async function GET(request: Request): Promise<Response> {
  return withComputeHostRoute(request, (deps) => computeHostRoutes.challenge(deps));
}
