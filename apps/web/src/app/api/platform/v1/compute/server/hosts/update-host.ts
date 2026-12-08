import { answer } from "../answer";
import { invalid } from "../invalid";
import { isId } from "../is-id";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

/** Asks a host to update its agent. */
export async function updateHost(deps: ComputeRouteDeps, hostId: string): Promise<ComputeRouteAnswer> {
  if (!isId(hostId)) return invalid("Name the compute host.");
  return answer({ host: await deps.service.updateHostAgent(deps.scope, hostId, deps.operationId) });
}
