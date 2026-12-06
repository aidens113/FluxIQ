import { createHash } from "node:crypto";
import type { AutomationStudioRecordField, AutomationStudioRecordOutput } from "@fluxiq/contracts/records";
import type { JsonObject } from "../../../../../core/index.ts";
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
 * other columns never meet in it. When the caller explicitly supplied `recordOutput`
 * (`datasetId` / `writeMode`), preserve that output contract while still keeping
 * the captured schema and Core's `recordsPath`.
 */
export function environmentRecordOutput(node: string, data: EnvironmentReadData, callerRecordOutput?: JsonObject): AutomationStudioRecordOutput | undefined {
  const schema = environmentRecordSchema(data);
  if (!schema) return undefined;
  const fields = schema.fields.map((field): AutomationStudioRecordField => ({ ...field, valueType: field.valueType === "string" || field.valueType === "url" || field.valueType === "datetime" ? "string" : "json" }));
  const named = fields.map(({ label: _label, ...field }) => field).sort((a, b) => (a.id < b.id ? -1 : 1));
  const digest = createHash("sha256").update(JSON.stringify([data.list?.key ?? null, named])).digest("hex").slice(0, 16);
  const callerDatasetId = typeof callerRecordOutput?.datasetId === "string" && callerRecordOutput.datasetId.trim() ? callerRecordOutput.datasetId.trim() : undefined;
  const callerWriteMode = callerRecordOutput?.writeMode === "replace" || callerRecordOutput?.writeMode === "append" ? callerRecordOutput.writeMode : undefined;
  const callerLabel = typeof callerRecordOutput?.label === "string" && callerRecordOutput.label.trim() ? callerRecordOutput.label.trim() : undefined;
  const callerPurpose: "answer" | "intermediate" | undefined = callerRecordOutput?.purpose === "intermediate"
    ? "intermediate"
    : callerRecordOutput?.purpose === "answer" || callerRecordOutput?.purpose === "result"
      ? "answer"
      : undefined;
  return {
    datasetId: callerDatasetId ?? `${node.replace(/[^A-Za-z0-9._:-]/gu, "_").slice(0, 180)}.${digest}`,
    label: callerLabel ?? node.slice(0, 200),
    recordsPath: ENVIRONMENT_RECORDS_PATH,
    schema: { ...schema, fields },
    writeMode: callerWriteMode ?? "append",
    ...(callerPurpose === undefined ? {} : { purpose: callerPurpose })
  };
}
