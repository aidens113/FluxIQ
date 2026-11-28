import type { DataStep } from "@fluxiq/contracts/fluxnode";
import type { ProcessingContext, ProcessingRecord } from "../index.ts";
import { PipelineError } from "../errors/index.ts";
import { evaluateExpression } from "../expression/index.ts";
import { compileRegexExtractor } from "../regex/index.ts";
import { deriveRecord } from "./derive-record.ts";
import { recordWithFields } from "./record-with-fields.ts";

/** Retains each parent and a truthful match result; filtering is a separate explicit operation. */
export function regexStep(step: Extract<DataStep, { kind: "regex" }>, records: readonly ProcessingRecord[], context: ProcessingContext): ProcessingRecord[] {
  const extract = compileRegexExtractor(step.pattern, step.flags, step.mode);
  return records.map((record, index) => {
    const value = evaluateExpression(step.from, { record: record.data, inputs: context.inputs });
    if (typeof value !== "string") throw new PipelineError("pipeline.regex_not_text", `Step "${step.id}" needs text for regex extraction.`, step.id);
    const matched = extract(value);
    return deriveRecord(context, step.id, recordWithFields(record.data, [[step.as, matched]]), [`/${index}`], record.lineage);
  });
}
