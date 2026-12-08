import { answer } from "../answer";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

/** How much compute is wanted per pool, with the plain sentence for a person. */
export async function getDemand(deps: ComputeRouteDeps): Promise<ComputeRouteAnswer> {
  return answer({ demand: await deps.service.demand(deps.scope) });
}
