import { answer } from "../answer";
import { invalid } from "../invalid";
import { isId } from "../is-id";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

/** Stops new cloud browsers starting on a host (`{ draining: true }`) or lets them start again. */
export async function drainHost(deps: ComputeRouteDeps, hostId: string, body: Record<string, unknown>): Promise<ComputeRouteAnswer> {
  if (!isId(hostId)) return invalid("Name the compute host.");
  if (typeof body.draining !== "boolean") return invalid("Send `draining` as true or false.");
  return answer({ host: await deps.service.drainHost(deps.scope, hostId, body.draining, deps.operationId) });
}
