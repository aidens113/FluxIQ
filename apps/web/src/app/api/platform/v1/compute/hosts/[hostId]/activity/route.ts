import { appRouteIamContract } from "../../../../../../../../lib/app-route-iam";
import { hostActivity, withComputeRoute } from "../../../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACTIVITY = appRouteIamContract("GET", "/api/platform/v1/compute/hosts/[hostId]/activity");

/** One host's recent activity, newest first, 50 at a time; `?before=<ms>` asks for older. */
export async function GET(request: Request, context: { params: Promise<{ hostId: string }> }): Promise<Response> {
  const { hostId } = await context.params;
  return withComputeRoute(request, ACTIVITY, (deps) => hostActivity(deps, hostId, new URL(request.url).searchParams));
}
