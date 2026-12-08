import { appRouteIamContract } from "../../../../../../lib/app-route-iam";
import { getDemand, withComputeRoute } from "../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEMAND = appRouteIamContract("GET", "/api/platform/v1/compute/demand");

/** How much compute is wanted per pool, and the sentence that says how many hosts to add. */
export async function GET(request: Request): Promise<Response> {
  return withComputeRoute(request, DEMAND, (deps) => getDemand(deps));
}
