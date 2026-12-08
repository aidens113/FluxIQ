import { appRouteIamContract } from "../../../../../../lib/app-route-iam";
import { listHosts, withComputeRoute } from "../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LIST = appRouteIamContract("GET", "/api/platform/v1/compute/hosts");

/** The compute hosts, with what each holds now. */
export async function GET(request: Request): Promise<Response> {
  return withComputeRoute(request, LIST, (deps) => listHosts(deps));
}
