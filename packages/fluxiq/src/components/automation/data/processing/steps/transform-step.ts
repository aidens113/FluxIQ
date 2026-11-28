import { isJsonObject, type DataExpression } from "@fluxiq/contracts/fluxnode";
import type { ProcessingContext, ProcessingRecord } from "../index.ts";
import { PipelineError } from "../errors/index.ts";
import { evaluateExpression } from "../expression/index.ts";
import { deriveRecord } from "./derive-record.ts";

/** An expression transform; callbacks remain owned by the service boundary. */
export function transformStep(step: { id: string; expression: DataExpression }, records: readonly ProcessingRecord[], context: ProcessingContext): ProcessingRecord[] {
  return records.map((record, index) => {
    const value = evaluateExpression(step.expression, { record: record.data, inputs: context.inputs });
    if (!isJsonObject(value)) throw new PipelineError("pipeline.transform_not_object", `Step "${step.id}": the expression gave ${value === null ? "null" : typeof value}, not a record.`, step.id);
    return deriveRecord(context, step.id, value, [`/${index}`], record.lineage);
  });
}
