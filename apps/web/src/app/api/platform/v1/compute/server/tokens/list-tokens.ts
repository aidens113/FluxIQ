import { answer } from "../answer";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

/** The enrolment tokens, without their values (they were shown once). */
export async function listTokens(deps: ComputeRouteDeps): Promise<ComputeRouteAnswer> {
  return answer({ tokens: await deps.service.listTokens(deps.scope) });
}
