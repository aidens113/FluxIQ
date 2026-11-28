import type { JsonObject, JsonValue } from "../core.ts";
import { isPlainRecord } from "./is-plain-record.ts";
import { copyAutomationStudioRecordJson } from "./json/index.ts";
import type { AutomationStudioRecordField, AutomationStudioRecordSchema } from "./schema.ts";

export type AutomationStudioRecordValidationOptions = {
  /** @deprecated Parsed for old callers; capture/computation always validates every row. Use process.limit for an answer limit. */
  maxRecords?: number | undefined;
};

export type AutomationStudioRecordValidationResult = {
  /** Valid rows, each a fresh object holding only `include` fields, in schema order. */
  rows: JsonObject[];
  /** Rows refused: not an object, a required field missing or a value of the wrong type. */
  invalidCount: number;
  /** Compatibility field. Validation never truncates a row collection. */
  truncated: boolean;
  /** Stable codes prefixed `records.`, each listed once. Never a row value. */
  issues: string[];
};

type CellResult = { ok: true; value: JsonValue | undefined } | { ok: false; issue: string };

/**
 * Validates untrusted rows against a record schema by allowlist copy.
 *
 * Each kept row is built field by field from the schema, so `exclude` fields,
 * `encrypt` fields (until K11), and unknown keys never reach it. A missing,
 * `undefined`, or `null` value is absent: fatal for a required field, omitted
 * otherwise. `string` accepts a string, or a finite number or boolean turned
 * into a string; `number` only a finite number; `boolean` only a boolean;
 * `url` a string that parses as an `http:` or `https:` URL; `datetime` a
 * string `Date.parse` accepts; `json` any finite, acyclic JSON tree.
 */
export function validateAutomationStudioRecords(
  rows: unknown,
  schema: AutomationStudioRecordSchema,
  options: AutomationStudioRecordValidationOptions = {}
): AutomationStudioRecordValidationResult {
  if (options.maxRecords !== undefined && (!Number.isSafeInteger(options.maxRecords) || options.maxRecords < 1)) {
    return { rows: [], invalidCount: 0, truncated: false, issues: ["records.invalid_max_records"] };
  }
  if (!Array.isArray(rows)) return { rows: [], invalidCount: 0, truncated: false, issues: ["records.not_array"] };
  const fields = schema.fields.filter((field) => field.handling === undefined || field.handling === "include");
  const kept: JsonObject[] = [];
  const issues = new Set<string>();
  let invalidCount = 0;
  for (let index = 0; index < rows.length; index += 1) {
    let copied: JsonObject | string;
    try {
      copied = copyRow(rows[index], fields);
    } catch {
      copied = "records.invalid_row";
    }
    if (typeof copied === "string") {
      invalidCount += 1;
      issues.add(copied);
    } else {
      kept.push(copied);
    }
  }
  return { rows: kept, invalidCount, truncated: false, issues: [...issues] };
}

/** The copied row, or the issue code that makes the row invalid. */
function copyRow(row: unknown, fields: readonly AutomationStudioRecordField[]): JsonObject | string {
  if (!isPlainRecord(row)) return "records.row_not_object";
  const entries: Array<[string, JsonValue]> = [];
  for (const field of fields) {
    const raw = Object.hasOwn(row, field.id) ? row[field.id] : undefined;
    if (raw === undefined || raw === null) {
      if (field.required === true) return "records.required_missing";
      continue;
    }
    const cell = copyCell(raw, field);
    if (!cell.ok) return cell.issue;
    if (cell.value !== undefined) entries.push([field.id, cell.value]);
  }
  // Object.fromEntries defines own properties, so a field id can never reach a prototype.
  const copied: JsonObject = Object.fromEntries(entries);
  return copied;
}

function copyCell(value: unknown, field: AutomationStudioRecordField): CellResult {
  switch (field.valueType) {
    case "string":
      if (typeof value === "string") return { ok: true, value };
      if ((typeof value === "number" && Number.isFinite(value)) || typeof value === "boolean") return { ok: true, value: String(value) };
      return { ok: false, issue: "records.invalid_value" };
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? { ok: true, value } : { ok: false, issue: "records.invalid_value" };
    case "boolean":
      return typeof value === "boolean" ? { ok: true, value } : { ok: false, issue: "records.invalid_value" };
    case "url":
      return typeof value === "string" && isHttpUrl(value) ? { ok: true, value } : { ok: false, issue: "records.invalid_value" };
    case "datetime":
      return typeof value === "string" && !Number.isNaN(Date.parse(value)) ? { ok: true, value } : { ok: false, issue: "records.invalid_value" };
    case "json": {
      const copied = copyAutomationStudioRecordJson(value);
      return copied === undefined ? { ok: false, issue: "records.invalid_value" } : { ok: true, value: copied };
    }
    default:
      return { ok: false, issue: "records.invalid_value" };
  }
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
