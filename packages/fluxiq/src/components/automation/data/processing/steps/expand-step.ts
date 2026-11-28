import type { DataStep } from "@fluxiq/contracts/fluxnode";
import type { ProcessingContext, ProcessingRecord } from "../index.ts";
import { PipelineError } from "../errors/index.ts";
import { evaluateExpression } from "../expression/index.ts";
import { deriveRecord } from "./derive-record.ts";
import { recordWithFields } from "./record-with-fields.ts";

/** Explicit flat-map: empty arrays emit none; every other array item keeps its position and value. */
export function expandStep(step: Extract<DataStep, { kind: "expand" }>, records: readonly ProcessingRecord[], context: ProcessingContext): ProcessingRecord[] {
  const output: ProcessingRecord[] = [];
  records.forEach((record, recordIndex) => {
    const value = evaluateExpression(step.from, { record: record.data, inputs: context.inputs });
    if (!Array.isArray(value)) throw new PipelineError("pipeline.expand_not_array", `Step "${step.id}" needs an array to expand.`, step.id);
    value.forEach((item, index) => {
      const fields: Array<readonly [string, typeof item]> = [[step.as, item]];
      if (step.indexAs !== undefined) fields.push([step.indexAs, index]);
      output.push(deriveRecord(context, step.id, recordWithFields(record.data, fields), [`/${recordIndex}`], record.lineage));
    });
  });
  return output;
}
