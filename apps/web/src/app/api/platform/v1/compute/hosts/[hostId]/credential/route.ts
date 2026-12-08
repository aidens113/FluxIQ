import { computeHostRoutes } from "fluxiq/platform";
import { readComputeRouteBody, withComputeHostRoute } from "../../../../../../../../server/compute/channel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A short-lived credential for a compute host, signed with its key over a fresh challenge. */
export async function POST(request: Request, context: { params: Promise<{ hostId: string }> }): Promise<Response> {
  const { hostId } = await context.params;
  return withComputeHostRoute(request, async (deps) => {
    const read = await readComputeRouteBody(request);
    return read.ok ? computeHostRoutes.credential(deps, hostId, read.body) : read.answer;
  });
}
