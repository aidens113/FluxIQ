import type { ServerComputePool } from "../../server-settings/index.ts";
import type { ComputePool } from "../model/index.ts";
import type { ComputePoolDefaults } from "./types.ts";

/** Core creates no machines in an enrolled pool: its size is the hosts people enrol. */
const ENROLLED_MACHINES = 0;

/** A pool the settings file declares, as a pool record: the install's, read-only in the panel. */
export function computePoolFromFile(pool: ServerComputePool, defaults: ComputePoolDefaults): ComputePool {
  const common = {
    poolId: pool.poolId,
    name: pool.name,
    owner: { kind: "install" } as const,
    source: "file" as const,
    tenancy: pool.tenancy,
    hostReserve: { ...pool.hostReserve },
    allowPrivateRanges: [...pool.allowPrivateRanges]
  };
  if (pool.kind === "enrolled") {
    return { ...common, kind: "enrolled", machines: null, min: ENROLLED_MACHINES, max: ENROLLED_MACHINES, headroom: defaults.headroom, quietPeriodMinutes: defaults.quietPeriodMinutes };
  }
  return {
    ...common,
    kind: "provisioned",
    machines: { ...pool.machines },
    min: pool.min,
    max: pool.max,
    headroom: pool.headroom,
    quietPeriodMinutes: pool.quietPeriodMinutes
  };
}
