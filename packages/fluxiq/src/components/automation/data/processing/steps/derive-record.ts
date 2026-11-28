import type { DataLineage } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../../core/index.ts";
import type { ProcessingRecord, ProcessingContext } from "../index.ts";

/**
 * A record a data step computed: the lineage it carried in, plus one `derived` entry
 * naming this step and all pointers (into the step input list) it came from.
 */
export function deriveRecord(context: ProcessingContext, stepId: string, data: JsonObject, from: readonly string[], carried: readonly DataLineage[]): ProcessingRecord {
  const pointers = [...from];
  const entry: DataLineage = {
    pointer: "",
    runId: context.runId,
    ...(context.flowId === undefined ? {} : { flowId: context.flowId }),
    stepId,
    source: { kind: "derived", from: pointers.length > 0 ? pointers : [""] }
  };
  return { data, lineage: [...carried, entry] };
}
