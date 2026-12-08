import { appRouteIamContract } from "../../../../../../../../lib/app-route-iam";
import { readJsonBody, verifyCloudAccount, withComputeRoute } from "../../../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VERIFY = appRouteIamContract("POST", "/api/platform/v1/compute/cloud-accounts/[cloudAccountId]/verify");

/** Checks that Core can use the account: `{ roleReference? }`. */
export async function POST(request: Request, context: { params: Promise<{ cloudAccountId: string }> }): Promise<Response> {
  const { cloudAccountId } = await context.params;
  const read = await readJsonBody(request);
  return withComputeRoute(request, VERIFY, async (deps) => (read.ok ? verifyCloudAccount(deps, cloudAccountId, read.body) : read.answer));
}
