import { appRouteIamContract } from "../../../../../../../../lib/app-route-iam";
import { drainHost, readJsonBody, withComputeRoute } from "../../../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DRAIN = appRouteIamContract("POST", "/api/platform/v1/compute/hosts/[hostId]/drain");

/** `{ draining: true }` stops new cloud browsers starting on the host; `{ draining: false }` lets them start again. */
export async function POST(request: Request, context: { params: Promise<{ hostId: string }> }): Promise<Response> {
  const { hostId } = await context.params;
  const read = await readJsonBody(request);
  return withComputeRoute(request, DRAIN, async (deps) => (read.ok ? drainHost(deps, hostId, read.body) : read.answer));
}
