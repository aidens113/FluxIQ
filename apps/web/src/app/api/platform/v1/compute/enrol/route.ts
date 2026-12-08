import { computeHostRoutes } from "fluxiq/platform";
import { computeRequestAddress, readComputeRouteBody, withComputeHostRoute } from "../../../../../../server/compute/channel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Enrols a compute host: proof of its key over a fresh challenge, and one use of its join token. */
export async function POST(request: Request): Promise<Response> {
  return withComputeHostRoute(request, async (deps) => {
    const read = await readComputeRouteBody(request);
    return read.ok ? computeHostRoutes.enrol(deps, read.body, computeRequestAddress(request)) : read.answer;
  });
}
