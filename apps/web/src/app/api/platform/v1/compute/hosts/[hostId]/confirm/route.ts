import { appRouteIamContract } from "../../../../../../../../lib/app-route-iam";
import { confirmHost, readJsonBody, withComputeRoute } from "../../../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CONFIRM = appRouteIamContract("POST", "/api/platform/v1/compute/hosts/[hostId]/confirm");

/** Confirms the memory, CPUs and disk an enrolled host may use: `{ memoryBytes, cpus, diskBytes }`. */
export async function POST(request: Request, context: { params: Promise<{ hostId: string }> }): Promise<Response> {
  const { hostId } = await context.params;
  const read = await readJsonBody(request);
  return withComputeRoute(request, CONFIRM, async (deps) => (read.ok ? confirmHost(deps, hostId, read.body) : read.answer));
}
