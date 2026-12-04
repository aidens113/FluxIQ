import { z } from "zod";
import { AUTOMATION_STUDIO_RECORD_FIELD_MARKS, AUTOMATION_STUDIO_RECORD_SEMANTIC_TYPES, AUTOMATION_STUDIO_RECORD_VALUE_TYPES } from "../../record-sets/index.ts";
import type { EnvironmentDataResult } from "./result.ts";

const text = z.string().refine((value) => value.trim() !== "", "Expected text.");
const count = z.number().int().nonnegative();
const row = z.record(z.unknown());
const column = z.object({
  key: text,
  label: text.optional(),
  valueType: z.enum(AUTOMATION_STUDIO_RECORD_VALUE_TYPES).optional(),
  semanticType: z.enum(AUTOMATION_STUDIO_RECORD_SEMANTIC_TYPES).optional(),
  mark: z.enum(AUTOMATION_STUDIO_RECORD_FIELD_MARKS).optional(),
  attribute: text.optional(),
  node: z.literal(true).optional(),
  identifies: z.literal(true).optional(),
  hidden: z.literal(true).optional(),
  secret: z.literal(true).optional()
}).strict();
const leftOut = z.object({
  row,
  failed: z.array(count).min(1),
  position: z.object({ part: count.positive(), item: count.positive() }).strict().optional(),
  marks: z.array(z.object({ kind: z.literal("outside"), said: text, entity: text.optional() }).strict()).min(1).optional()
}).strict();
const assumption = z.object({ path: text, written: text, column: text, how: z.enum(["spelling", "nearest"]), score: z.number().min(0).max(1) }).strict();
/** One or more `name=value` parts joined by `&`, as Core's record batches take a place. */
const place = z.string().regex(/^[a-z][a-z0-9_-]{0,31}=[A-Za-z0-9_.~-]{1,128}(?:&[a-z][a-z0-9_-]{0,31}=[A-Za-z0-9_.~-]{1,128}){0,3}$/u);

/**
 * A data result's shape. A row's values are not looked into here: they are
 * copied as JSON where the rows are read. The cast bridges optional keys (see
 * the node schema) and the rows' unread values.
 */
export const environmentDataResultSchema = z.object({
  columns: z.array(column),
  rows: z.array(row).optional(),
  recordsCapture: z.object({ version: z.literal(1), captureId: text, datasetId: text }).strict().optional(),
  coverage: z.object({ complete: z.boolean(), more: z.boolean().optional(), reason: z.string().regex(/^[a-z][a-z0-9_.-]{0,99}$/u).optional() }).strict(),
  list: z.object({ key: text, place: place.optional() }).strict().optional(),
  asked: z.array(text).optional(),
  assumptions: z.array(assumption).optional(),
  conditions: z.object({ tested: z.array(z.object({ column: text.optional(), keptValues: z.array(z.string()).optional() }).strict()).min(1), leftOut: z.array(leftOut) }).strict().optional()
}).strict().superRefine((value, context) => {
  const issue = (path: (string | number)[], message: string): void => context.addIssue({ code: z.ZodIssueCode.custom, path, message });
  if ((value.rows === undefined) === (value.recordsCapture === undefined)) issue(["rows"], "Give the rows, or the capture that holds them, and not both.");
  const keys = new Set(value.columns.map((entry) => entry.key));
  if (keys.size !== value.columns.length) issue(["columns"], "Two columns have one key.");
  value.asked?.forEach((key, index) => {
    if (!keys.has(key)) issue(["asked", index], "Not a declared column.");
  });
  value.assumptions?.forEach((entry, index) => {
    if (!keys.has(entry.column)) issue(["assumptions", index, "column"], "Not a declared column.");
  });
  const conditions = value.conditions;
  conditions?.tested.forEach((entry, index) => {
    if (entry.column !== undefined && !keys.has(entry.column)) issue(["conditions", "tested", index, "column"], "Not a declared column.");
  });
  conditions?.leftOut.forEach((entry, index) => {
    if (entry.failed.some((failed) => failed >= conditions.tested.length) || new Set(entry.failed).size !== entry.failed.length) issue(["conditions", "leftOut", index, "failed"], "Each is the place of one condition, once.");
  });
}) as unknown as z.ZodType<EnvironmentDataResult, z.ZodTypeDef, unknown>;
