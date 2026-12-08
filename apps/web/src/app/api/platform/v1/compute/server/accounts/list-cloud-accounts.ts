import { answer } from "../answer";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

/** The connected cloud accounts; the views say whether an access key is held, never what it is. */
export async function listCloudAccounts(deps: ComputeRouteDeps): Promise<ComputeRouteAnswer> {
  return answer({ accounts: await deps.service.listCloudAccounts(deps.scope) });
}
