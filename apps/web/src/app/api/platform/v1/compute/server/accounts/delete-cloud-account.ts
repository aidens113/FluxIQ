import { answer } from "../answer";
import { invalid } from "../invalid";
import { isId } from "../is-id";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

/** Removes a connected account; the service refuses while a pool uses it. */
export async function deleteCloudAccount(deps: ComputeRouteDeps, cloudAccountId: string): Promise<ComputeRouteAnswer> {
  if (!isId(cloudAccountId)) return invalid("Name the cloud account.");
  await deps.service.deleteCloudAccount(deps.scope, cloudAccountId, deps.operationId);
  return answer({});
}
