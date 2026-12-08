import { appRouteIamContract } from "../../../../../../../lib/app-route-iam";
import { deleteCloudAccount, withComputeRoute } from "../../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REMOVE = appRouteIamContract("DELETE", "/api/platform/v1/compute/cloud-accounts/[cloudAccountId]");

/** Removes a connected cloud account that no pool uses. */
export async function DELETE(request: Request, context: { params: Promise<{ cloudAccountId: string }> }): Promise<Response> {
  const { cloudAccountId } = await context.params;
  return withComputeRoute(request, REMOVE, (deps) => deleteCloudAccount(deps, cloudAccountId));
}
