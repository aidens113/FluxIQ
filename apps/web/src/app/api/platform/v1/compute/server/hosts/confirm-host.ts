import { answer } from "../answer";
import { invalid } from "../invalid";
import { isId } from "../is-id";
import type { ComputeRouteAnswer, ComputeRouteDeps } from "../types";

const POSITIVE = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

/** Confirms the memory (bytes), CPUs and disk (bytes) an enrolled host may use; the service refuses more than the host reports. */
export async function confirmHost(deps: ComputeRouteDeps, hostId: string, body: Record<string, unknown>): Promise<ComputeRouteAnswer> {
  if (!isId(hostId)) return invalid("Name the compute host.");
  const { memoryBytes, cpus, diskBytes } = body;
  if (!POSITIVE(memoryBytes) || !POSITIVE(cpus) || !POSITIVE(diskBytes)) return invalid("Send memoryBytes, cpus and diskBytes as positive numbers.");
  return answer({ host: await deps.service.confirmHost(deps.scope, hostId, { memoryBytes, cpus, diskBytes }, deps.operationId) });
}
