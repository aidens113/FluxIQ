import { createHash } from "node:crypto";
import type { EnvironmentHeldValues } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioRecordField, AutomationStudioRecordOutput } from "@fluxiq/contracts/records";
import type { EnvironmentReadData } from "../../read/index.ts";
import { environmentRecordSchema } from "../record-schema.ts";
import { ENVIRONMENT_RECORDS_PATH } from "./records-path.ts";

/**
 * The record output a step that made this read is saved with, so every later
 * run of it, which no model watches, writes its rows to the run's dataset as
 * the exploration did. Undefined for rows no record schema holds.
 *
 * It must refuse no row of a later read, whose values this one never saw: a
 * column is text where this read's values were, and otherwise any value. That
 * never lets another column's values in: a field's id is its key's alone
 * (`environmentColumnId`), so a row holds under it that key's value or nothing.
 * What a column means stays (`semanticType`, `mark`, the columns that identify a
 * row).
 *
 * The dataset is named from the node, the list and the columns, whatever their
 * order and labels, so the parts of one list fill one dataset, and reads with
 * other columns never meet in it.
 */
export function environmentRecordOutput(node: string, data: EnvironmentReadData, held?: EnvironmentHeldValues): AutomationStudioRecordOutput | undefined {
  const schema = environmentRecordSchema(data, held === undefined ? {} : { held });
  if (!schema) return undefined;
  const fields = schema.fields.map((field): AutomationStudioRecordField => ({ ...field, valueType: field.valueType === "string" || field.valueType === "url" || field.valueType === "datetime" ? "string" : "json" }));
  const named = fields.map(({ label: _label, ...field }) => field).sort((a, b) => (a.id < b.id ? -1 : 1));
  const digest = createHash("sha256").update(JSON.stringify([data.list?.key ?? null, named])).digest("hex").slice(0, 16);
  return { datasetId: `${node.replace(/[^A-Za-z0-9._:-]/gu, "_").slice(0, 180)}.${digest}`, label: node.slice(0, 200), recordsPath: ENVIRONMENT_RECORDS_PATH, schema: { ...schema, fields }, writeMode: "append" };
}
