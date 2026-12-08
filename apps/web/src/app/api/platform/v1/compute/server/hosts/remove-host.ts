import { answer } from "../answer";
import { invalid } from "../invalid";
import { isId } from "../is-id";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

/** Removes a host; its credential ends at once. */
export async function removeHost(deps: ComputeRouteDeps, hostId: string): Promise<ComputeRouteAnswer> {
  if (!isId(hostId)) return invalid("Name the compute host.");
  await deps.service.removeHost(deps.scope, hostId, deps.operationId);
  return answer({});
}
