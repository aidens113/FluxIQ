import { appRouteIamContract } from "../../../../../../lib/app-route-iam";
import { listPools, poolClaim, readJsonBody, savePool, withComputeRoute } from "../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PATH = "/api/platform/v1/compute/pools";
const LIST = appRouteIamContract("GET", PATH);

/** The pools; those from the server file say so and are read-only. */
export async function GET(request: Request): Promise<Response> {
  return withComputeRoute(request, LIST, (deps) => listPools(deps));
}

/** Creates or changes a pool. Decided as the kind the body claims: enrolled by managing hosts, provisioned by managing cloud accounts. */
export async function PUT(request: Request): Promise<Response> {
  const read = await readJsonBody(request);
  const contract = appRouteIamContract("PUT", PATH, poolClaim(read.ok ? read.body.kind : undefined));
  return withComputeRoute(request, contract, async (deps) => (read.ok ? savePool(deps, read.body) : read.answer));
}
