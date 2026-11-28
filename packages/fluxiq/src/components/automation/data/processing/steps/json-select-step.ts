import type { DataStep } from "@fluxiq/contracts/fluxnode";
import type { ProcessingContext, ProcessingRecord } from "../index.ts";
import { selectJsonValues } from "../json/index.ts";
import { deriveRecord } from "./derive-record.ts";
import { recordWithFields } from "./record-with-fields.ts";

/** One parent-preserving record per actual selected value, including null and empty containers. */
export function jsonSelectStep(step: Extract<DataStep, { kind: "json_select" }>, records: readonly ProcessingRecord[], context: ProcessingContext): ProcessingRecord[] {
  const output: ProcessingRecord[] = [];
  records.forEach((record, index) => {
    for (const selected of selectJsonValues(record.data, step.path)) {
      const fields: Array<readonly [string, typeof selected.value]> = [[step.as, selected.value]];
      if (step.pointerAs !== undefined) fields.push([step.pointerAs, selected.pointer]);
      output.push(deriveRecord(context, step.id, recordWithFields(record.data, fields), [`/${index}${selected.pointer}`], record.lineage));
    }
  });
  return output;
}
