// The rows a read kept, read from the call's whole result: the one reader the loop's row comparisons share.
//
// **Why the whole result, not its evidence.** Since t1106 a read's complete rows are private. They ride on the result
// as the capture (`automationStudioDatasetCaptureData`, selected rows under `outputs.records`) and are never in the
// evidence the model sees, so a reader that looked only at the evidence compared nothing. Every row comparison here
// (the re-run check `../node-tools/rerun-checked-rows.ts`, the draft's read tests
// `../evidence-loop/framework-draft/read-tests.ts`, the loop's row digests
// `../repeat-guard/loop-detection/row-digests.ts`) reads through this one function.
//
// **Order.** The captured selected rows when the result holds a capture (all of them: a model-view allowance never
// shortens what is compared), else Core's own `readRows.rows`, else the list under the domain's declared
// `holder.member` (`readRowsKey`). The last two are the evidence path: an answer recorded before t1106 holds its rows
// there, and a replayed read names them under `readRows`.
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { automationStudioDatasetCaptureData } from "../../../engine/automation/records/source/index.ts";

/** Core's own member naming a read's rows: the judge's key (`../../result-verification/build-test/read-rows.ts`). */
const READ_ROWS_KEY = "readRows";

/** What the reader needs of a call's result: its evidence, and its outputs where the capture's selected rows are. */
export type AutomationStudioLlmKeptRowsSource = { evidence: JsonValue; outputs?: JsonObject | undefined };

/** The rows the call's result kept, or `undefined` when it names none. */
export function automationStudioLlmKeptRows(execution: AutomationStudioLlmKeptRowsSource, readRowsKey: string | undefined): readonly JsonValue[] | undefined {
  const data = automationStudioDatasetCaptureData.of(execution);
  if (data) return Array.isArray(execution.outputs?.records) ? execution.outputs.records : data.records;
  return automationStudioLlmEvidenceKeptRows(execution.evidence, readRowsKey);
}

/** The rows an evidence value names: Core's `readRows.rows`, else the list under the domain's declared `holder.member`. */
export function automationStudioLlmEvidenceKeptRows(evidence: JsonValue | undefined, readRowsKey: string | undefined): readonly JsonValue[] | undefined {
  if (!isObject(evidence)) return undefined;
  const named = evidence[READ_ROWS_KEY];
  if (isObject(named) && Array.isArray(named.rows)) return named.rows;
  const [holder, member, ...more] = readRowsKey?.split(".") ?? [];
  if (!holder || !member || more.length) return undefined;
  const held = evidence[holder];
  const rows = isObject(held) ? held[member] : undefined;
  return Array.isArray(rows) ? rows : undefined;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
