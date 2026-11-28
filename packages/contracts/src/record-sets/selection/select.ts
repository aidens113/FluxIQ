import type { JsonObject } from "../../core.ts";
import { processAutomationStudioRecordRows } from "../process/index.ts";
import type { AutomationStudioRecordSchema } from "../schema.ts";
import type { AutomationStudioRecordSelection } from "./type.ts";
import { parseAutomationStudioRecordSelection } from "./parse.ts";

/** Select complete private rows in dedupe/sort/limit order while preserving every safe field. */
export function selectAutomationStudioRecordRows(input: {
  rows: readonly JsonObject[];
  schema: AutomationStudioRecordSchema;
  selection?: AutomationStudioRecordSelection;
  now?: number;
}): { rows: JsonObject[]; originalCount: number; selectedCount: number } {
  const parsed = parseAutomationStudioRecordSelection(input.selection ?? {}, input.schema);
  if (!parsed.ok) throw new Error("record_selection.invalid");
  const result = processAutomationStudioRecordRows({ rows: input.rows.map((values) => ({ values, nodeId: "records.selection", batchKey: "records.selection" })), schema: input.schema, process: { ...parsed.selection, dedupe: parsed.selection.dedupe ?? false }, now: input.now ?? Date.now() });
  const rows = result.retainedRows as JsonObject[];
  return { rows, originalCount: input.rows.length, selectedCount: rows.length };
}
