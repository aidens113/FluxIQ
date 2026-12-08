import { answer } from "../answer";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

/** The compute hosts with what each holds now. */
export async function listHosts(deps: ComputeRouteDeps): Promise<ComputeRouteAnswer> {
  return answer({ hosts: await deps.service.listHosts(deps.scope) });
}
