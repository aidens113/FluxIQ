import { answer } from "../answer";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

/** The pools, those from the server file marked `source: "file"` (read-only in the panel). */
export async function listPools(deps: ComputeRouteDeps): Promise<ComputeRouteAnswer> {
  return answer({ pools: await deps.service.listPools(deps.scope) });
}
