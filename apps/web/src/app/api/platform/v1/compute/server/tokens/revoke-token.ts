import { answer } from "../answer";
import { invalid } from "../invalid";
import { isId } from "../is-id";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

/** Revokes an enrolment token. */
export async function revokeToken(deps: ComputeRouteDeps, tokenId: string): Promise<ComputeRouteAnswer> {
  if (!isId(tokenId)) return invalid("Name the token.");
  await deps.service.revokeToken(deps.scope, tokenId, deps.operationId);
  return answer({});
}
