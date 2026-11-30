import type { JsonObject } from "../../core.ts";
import { processAutomationStudioRecordRows } from "../process/index.ts";
import type { AutomationStudioRecordSchema } from "../schema.ts";
import type { AutomationStudioRecordSelection } from "./type.ts";
import { parseAutomationStudioRecordSelection } from "./parse.ts";
import { parseAutomationStudioRecordSchema } from "../parse-schema.ts";

/** A row-selection schema controls comparators and explicit handling, never an implicit column projection. */
function safeOriginal(values: JsonObject, excluded: ReadonlySet<string>): JsonObject {
  try {
    const result: JsonObject = {};
    for (const key of Reflect.ownKeys(values)) {
      if (typeof key === "string" && excluded.has(key)) continue;
      const descriptor = Object.getOwnPropertyDescriptor(values, key);
      if (!descriptor?.enumerable) continue;
      if (!("value" in descriptor)) throw new Error("record_selection.invalid_source");
      Object.defineProperty(result, key, { value: descriptor.value, enumerable: true, writable: true, configurable: true });
    }
    return result;
  } catch {
    throw new Error("record_selection.invalid_source");
  }
}

/** Select complete private rows in dedupe/sort/limit order while preserving every safe field. */
export function selectAutomationStudioRecordRows(input: {
  rows: readonly JsonObject[];
  schema: AutomationStudioRecordSchema;
  selection?: AutomationStudioRecordSelection;
  now?: number;
}): { rows: JsonObject[]; originalCount: number; selectedCount: number } {
  const schema = parseAutomationStudioRecordSchema(input.schema);
  if (!schema.ok) throw new Error(schema.issues.includes("record_schema.encrypt_unavailable") ? "record_schema.encrypt_unavailable" : "record_selection.invalid");
  const parsed = parseAutomationStudioRecordSelection(input.selection ?? {}, schema.schema);
  if (!parsed.ok) throw new Error("record_selection.invalid");
  const excluded = new Set(schema.schema.fields.filter(field => field.handling === "exclude").map(field => field.id));
  const originals = input.rows.map(values => safeOriginal(values, excluded));
  const position = Symbol("read selection position");
  const tagged = originals.map((original, index) => {
    const values = safeOriginal(original, excluded);
    Object.defineProperty(values, position, { value: index, enumerable: true });
    return { values, nodeId: "records.selection", batchKey: "records.selection" };
  });
  const result = processAutomationStudioRecordRows({ rows: tagged, schema: schema.schema, process: { ...parsed.selection, dedupe: parsed.selection.dedupe ?? false }, now: input.now ?? Date.now() });
  const rows = result.retainedRows.map(selected => {
    const index: unknown = Object.getOwnPropertyDescriptor(selected, position)?.value;
    if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0 || index >= originals.length) throw new Error("record_selection.lineage_unavailable");
    return originals[index]!;
  });
  return { rows, originalCount: input.rows.length, selectedCount: rows.length };
}
