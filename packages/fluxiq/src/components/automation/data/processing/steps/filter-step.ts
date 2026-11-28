import type { DataStep } from "@fluxiq/contracts/fluxnode";
import { evaluateExpression, isTruthy } from "../expression/index.ts";
import type { ProcessingRecord, ProcessingContext } from "../index.ts";

/** Keeps the records for which `where` is true. Records pass unchanged, lineage included. */
export function filterStep(step: Extract<DataStep, { kind: "filter" }>, records: readonly ProcessingRecord[], context: ProcessingContext): ProcessingRecord[] {
  return records.filter((record) => isTruthy(evaluateExpression(step.where, { record: record.data, inputs: context.inputs })));
}
