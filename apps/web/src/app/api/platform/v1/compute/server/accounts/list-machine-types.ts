import { answer } from "../answer";
import { invalid } from "../invalid";
import { isId } from "../is-id";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

const REGION = /^[a-z0-9-]{2,40}$/u;

/** The machine types a cloud account offers in `?region=`. */
export async function listMachineTypes(deps: ComputeRouteDeps, cloudAccountId: string, query: URLSearchParams): Promise<ComputeRouteAnswer> {
  const region = query.get("region") ?? "";
  if (!isId(cloudAccountId) || !REGION.test(region)) return invalid("Name the cloud account and a region.");
  return answer({ machineTypes: await deps.service.machineTypes(deps.scope, cloudAccountId, region) });
}
