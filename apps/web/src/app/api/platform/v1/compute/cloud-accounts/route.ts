import { appRouteIamContract } from "../../../../../../lib/app-route-iam";
import { connectCloudAccount, listCloudAccounts, readJsonBody, withComputeRoute } from "../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LIST = appRouteIamContract("GET", "/api/platform/v1/compute/cloud-accounts");
const CONNECT = appRouteIamContract("POST", "/api/platform/v1/compute/cloud-accounts");

/** The connected cloud accounts. No answer holds a key or secret. */
export async function GET(request: Request): Promise<Response> {
  return withComputeRoute(request, LIST, (deps) => listCloudAccounts(deps));
}

/** Starts connecting an account: `{ provider, name, method, accessKey? }`. */
export async function POST(request: Request): Promise<Response> {
  const read = await readJsonBody(request);
  return withComputeRoute(request, CONNECT, async (deps) => (read.ok ? connectCloudAccount(deps, read.body) : read.answer));
}
