import { appRouteIamContract } from "../../../../../../lib/app-route-iam";
import { createToken, listTokens, readJsonBody, withComputeRoute } from "../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LIST = appRouteIamContract("GET", "/api/platform/v1/compute/enrolment-tokens");
const CREATE = appRouteIamContract("POST", "/api/platform/v1/compute/enrolment-tokens");

/** The enrolment tokens, without their values. */
export async function GET(request: Request): Promise<Response> {
  return withComputeRoute(request, LIST, (deps) => listTokens(deps));
}

/** Makes a token for a pool: `{ poolId, uses?, expiresInMinutes? }`. The token is in this answer once and never again. */
export async function POST(request: Request): Promise<Response> {
  const read = await readJsonBody(request);
  return withComputeRoute(request, CREATE, async (deps) => (read.ok ? createToken(deps, read.body) : read.answer));
}
