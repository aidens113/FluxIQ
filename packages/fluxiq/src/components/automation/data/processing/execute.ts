import { dataStepSchema, isJsonObject } from "@fluxiq/contracts/fluxnode";
import { PipelineError } from "./errors/index.ts";
import type { ProcessingContext } from "./context.ts";
import type { ProcessingRecord } from "./record.ts";
import type { PureDataStep } from "./pure-step.ts";
import { aggregateStep, dedupeStep, expandStep, filterStep, joinStep, jsonSelectStep, limitStep, regexStep, sortStep, transformStep, validateStep } from "./steps/index.ts";

/** A pure operation dispatch, not a graph runner. External capabilities cannot be supplied. */
export function executePureDataStep(step: PureDataStep, records: readonly ProcessingRecord[], context: ProcessingContext, right?: readonly ProcessingRecord[]): ProcessingRecord[] {
  if (context.signal?.aborted) throw new PipelineError("pipeline.aborted", "The pipeline was stopped.", step.id);
  const parsed = dataStepSchema.safeParse(step);
  if (!parsed.success) throw new PipelineError("pipeline.bad_step", "The data step is not valid.", step.id);
  const declared = parsed.data;
  if (!records.every((record) => isJsonObject(record.data))) throw new PipelineError("pipeline.source_not_records", "The data step needs complete JSON records.", step.id);
  switch (declared.kind) {
    case "filter": return filterStep(declared, records, context);
    case "transform": {
      if (declared.expression === undefined || declared.callback !== undefined || declared.batchSize !== undefined) break;
      return transformStep({ id: declared.id, expression: declared.expression }, records, context);
    }
    case "dedupe": return dedupeStep(declared, records);
    case "sort": return sortStep(declared, records);
    case "limit": return limitStep(declared, records);
    case "aggregate": return aggregateStep(declared, records, context);
    case "validate": return validateStep(declared, records);
    case "json_select": return jsonSelectStep(declared, records, context);
    case "expand": return expandStep(declared, records, context);
    case "regex": return regexStep(declared, records, context);
    case "join": {
      if (!("step" in declared.with)) break;
      if (right === undefined) throw new PipelineError("pipeline.join_input_missing", "The pure join needs its right-side records.", step.id);
      if (!right.every((record) => isJsonObject(record.data))) throw new PipelineError("pipeline.source_not_records", "The join needs complete JSON records.", step.id);
      return joinStep(declared, records, right, context);
    }
    case "map": case "sink": break;
  }
  throw new PipelineError("pipeline.impure_step", "This operation needs capabilities outside pure data processing.", step.id);
}
