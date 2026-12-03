import { AUTOMATION_STUDIO_RECORD_SCHEMA_LIMITS, parseAutomationStudioRecordSchema, validateAutomationStudioRecords, type AutomationStudioRecordField, type AutomationStudioRecordSchema, type AutomationStudioRecordValueType } from "@fluxiq/contracts/records";
import type { JsonObject } from "../../../../core/index.ts";
import type { EnvironmentReadColumn, EnvironmentReadData } from "../read/index.ts";

/**
 * The record schema of a read's rows. It holds every column the model is shown,
 * asked for or not, and no other: the saved result is what a judge reads, so a
 * hidden column stays in the capture alone. With `items`, the `node` columns
 * too, for rows a Flow's loop acts on; without them, so that where an item stood
 * does not make two readings of one row different rows.
 *
 * A column's type is its declared one only where every value has it, else what
 * its values are, else `json`, so a schema never refuses a row it was made from.
 * Undefined for rows with no column to hold; null when the columns fit no record
 * schema (more of them than one holds), which the result path reports.
 */
export function environmentRecordSchema(data: EnvironmentReadData, options: { items?: boolean } = {}): AutomationStudioRecordSchema | null | undefined {
  const columns = data.columns.filter((column) => column.kind === "value" || (options.items === true && column.kind === "node"));
  if (columns.length === 0) return undefined;
  const labels = new Set<string>();
  const fields = columns.map((column): AutomationStudioRecordField => {
    const label = labels.has(column.label) || column.label.length > AUTOMATION_STUDIO_RECORD_SCHEMA_LIMITS.labelMaxLength ? column.id : column.label;
    labels.add(label);
    const field: AutomationStudioRecordField = { id: column.id, label, valueType: column.kind === "node" ? "json" : valueType(column, data.rows) };
    if (column.declared.semanticType !== undefined) field.semanticType = column.declared.semanticType;
    if (column.declared.mark !== undefined) field.mark = column.declared.mark;
    return field;
  });
  const primaryKey = columns.filter((column) => column.kind === "value" && column.declared.identifies === true).map((column) => column.id);
  const parsed = parseAutomationStudioRecordSchema({ schemaVersion: "0.1", fields, ...(primaryKey.length > 0 ? { primaryKey } : {}) });
  return parsed.ok ? parsed.schema : null;
}

function valueType(column: EnvironmentReadColumn, rows: readonly JsonObject[]): AutomationStudioRecordValueType {
  const found = new Set<string>();
  for (const row of rows) {
    const value = row[column.id];
    if (value !== undefined && value !== null) found.add(typeof value === "object" ? "json" : typeof value);
  }
  const declared = column.declared.valueType;
  if (found.size === 0) return declared ?? "json";
  if (found.size > 1) return "json";
  const [only] = found;
  if ((declared === "url" || declared === "datetime") && only === "string") {
    const field: AutomationStudioRecordField = { id: column.id, label: column.id, valueType: declared };
    if (validateAutomationStudioRecords(rows, { schemaVersion: "0.1", fields: [field] }).invalidCount === 0) return declared;
  }
  return only === "string" || only === "number" || only === "boolean" ? only : "json";
}
