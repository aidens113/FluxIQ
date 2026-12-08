import { answer } from "../answer";
import { invalid } from "../invalid";
import { isId } from "../is-id";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

/** Checks a connected account (`{ roleReference? }` names the role the person created from the template). */
export async function verifyCloudAccount(deps: ComputeRouteDeps, cloudAccountId: string, body: Record<string, unknown>): Promise<ComputeRouteAnswer> {
  if (!isId(cloudAccountId)) return invalid("Name the cloud account.");
  if (body.roleReference !== undefined && (typeof body.roleReference !== "string" || body.roleReference.length < 1 || body.roleReference.length > 2048)) return invalid("`roleReference` is the role's identifier.");
  const account = await deps.service.verifyCloudAccount(deps.scope, cloudAccountId, { ...(body.roleReference === undefined ? {} : { roleReference: body.roleReference }), operationId: deps.operationId });
  return answer({ account });
}
