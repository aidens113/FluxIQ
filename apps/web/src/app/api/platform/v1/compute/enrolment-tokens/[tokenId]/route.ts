import { appRouteIamContract } from "../../../../../../../lib/app-route-iam";
import { revokeToken, withComputeRoute } from "../../server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REVOKE = appRouteIamContract("DELETE", "/api/platform/v1/compute/enrolment-tokens/[tokenId]");

/** Revokes an enrolment token. */
export async function DELETE(request: Request, context: { params: Promise<{ tokenId: string }> }): Promise<Response> {
  const { tokenId } = await context.params;
  return withComputeRoute(request, REVOKE, (deps) => revokeToken(deps, tokenId));
}
