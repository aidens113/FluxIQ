import { isPlainRecord } from "../is-plain-record.ts";
import { parseAutomationStudioRecordProcessing, type AutomationStudioRecordSortKey } from "../process/index.ts";
import type { AutomationStudioRecordSchema } from "../schema.ts";
import type { AutomationStudioRecordSelection } from "./type.ts";

/** Strict fresh host selection metadata; no row values or inferred client intent enter this declaration. */
export function parseAutomationStudioRecordSelection(value: unknown, schema?: AutomationStudioRecordSchema): { ok: true; selection: AutomationStudioRecordSelection } | { ok: false; issues: string[] } {
  const invalid = { ok: false as const, issues: ["record_selection.invalid"] };
  if (!isPlainRecord(value) || Object.keys(value).some((key) => !["limit", "sort", "dedupe"].includes(key))) return invalid;
  const selection: AutomationStudioRecordSelection = {};
  if (value.limit !== undefined) {
    if (typeof value.limit !== "number" || !Number.isSafeInteger(value.limit) || value.limit < 1) return invalid;
    selection.limit = value.limit;
  }
  if (value.sort !== undefined) {
    if (!Array.isArray(value.sort)) return invalid;
    const sort: AutomationStudioRecordSortKey[] = [];
    for (const key of value.sort) {
      if (!isPlainRecord(key) || Object.keys(key).some((name) => !["field", "order", "as"].includes(name)) || typeof key.field !== "string" || !key.field.trim() || key.order !== "asc" && key.order !== "desc" || key.as !== undefined && !["auto", "number", "date", "text"].includes(String(key.as))) return invalid;
      const copied: AutomationStudioRecordSortKey = { field: key.field, order: key.order };
      if (key.as !== undefined) copied.as = key.as as NonNullable<AutomationStudioRecordSortKey["as"]>;
      sort.push(copied);
    }
    selection.sort = sort;
  }
  if (value.dedupe !== undefined) {
    if (!isPlainRecord(value.dedupe) || Object.keys(value.dedupe).some((key) => key !== "by") || !Array.isArray(value.dedupe.by) || !value.dedupe.by.length || value.dedupe.by.some((id) => typeof id !== "string" || !id.trim()) || new Set(value.dedupe.by).size !== value.dedupe.by.length) return invalid;
    selection.dedupe = { by: [...value.dedupe.by] as string[] };
  }
  if (schema && !parseAutomationStudioRecordProcessing({ ...selection, dedupe: selection.dedupe ?? false }, schema).ok) return invalid;
  return { ok: true, selection };
}
