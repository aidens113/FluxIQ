import { environmentDataResultSchema, environmentHeldValues, screenEnvironmentText, withoutEnvironmentSecretValues, type Environment, type EnvironmentDataResult } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentColumnId } from "./column-id.ts";
import { environmentReadColumns } from "./columns.ts";
import { environmentCoreRow } from "./core-row.ts";
import type { EnvironmentReadData } from "./data.ts";
import { environmentPlainRows } from "./plain-rows.ts";
import { environmentSecretAttributeValues } from "./secret-values.ts";

/**
 * - `rows`: the data, read whole.
 * - `other`: not rows (a number, a text, an object), which the call answers as
 *   it does any client value.
 * - `malformed`: shaped as a data result and not one; `issues` name places in
 *   the shape, never a row's key or value.
 * - `capture_needed`: the rows were streamed, and the caller did not hand over
 *   the records it read back.
 */
export type EnvironmentDataReading = { status: "rows"; data: EnvironmentReadData } | { status: "other" } | { status: "malformed"; issues: string[] } | { status: "capture_needed" };

/** The name of the record that keeps a row's never-shown values, made different from every column. */
const KEPT = "not_shown";
/** The code said where a text of a row repeats a secret value of the answer. */
const WITHHELD = "environment.value_withheld";

/**
 * Reads what a client answered for an action that returns rows. No row, column
 * or value is left out but what is secret: a column the call did not ask for,
 * one the model is not shown and one the client never declared are all kept. A
 * text that repeats a secret (an attribute any node of the answer marks secret,
 * or its own row's value of a secret column) is withheld whole.
 * `captured` is the records of the capture the answer names, read back through
 * the project's authorized reader, where the rows were streamed.
 */
export function readEnvironmentData(environment: Environment, rules: EnvironmentNodeRules, answered: JsonValue | undefined, captured?: readonly JsonObject[]): EnvironmentDataReading {
  if (answered === undefined) return { status: "other" };
  const plain = environmentPlainRows(environment, withoutEnvironmentSecretValues(answered));
  if (plain) return { status: "rows", data: asHeld(environment, rules, plain, plain.rows, answered) };
  if (typeof answered !== "object" || answered === null || Array.isArray(answered)) return { status: "other" };
  if (!Array.isArray(answered.columns) || !(Object.hasOwn(answered, "rows") || Object.hasOwn(answered, "recordsCapture"))) return { status: "other" };
  const parsed = environmentDataResultSchema.safeParse(answered);
  if (!parsed.success) return { status: "malformed", issues: parsed.error.issues.map((issue) => `${issue.path.slice(0, 4).join(".") || "data"}: ${issue.code}`) };
  // Read as it was sent: the schema's copy is only its check.
  const result = answered as unknown as EnvironmentDataResult;
  const rows = result.rows ?? captured;
  return rows === undefined ? { status: "capture_needed" } : { status: "rows", data: asHeld(environment, rules, result, rows as readonly JsonObject[], [answered, rows as unknown as JsonValue]) };
}

function asHeld(environment: Environment, rules: EnvironmentNodeRules, result: Pick<EnvironmentDataResult, "columns"> & Partial<EnvironmentDataResult>, given: readonly JsonObject[], answered: JsonValue): EnvironmentReadData {
  const columns = environmentReadColumns(environment, result.columns);
  const byKey = new Map(columns.map((column) => [column.key, column]));
  const secretKeys = new Set(result.columns.filter((column) => column.secret === true).map((column) => column.key));
  const keptId = environmentColumnId(KEPT, new Set(columns.map((column) => column.id)), columns.length);
  const everywhere = environmentHeldValues(environmentSecretAttributeValues(answered));
  const rowOf = (row: Readonly<Record<string, unknown>>): JsonObject => {
    const own = environmentHeldValues([...secretKeys].flatMap((key) => (Object.hasOwn(row, key) ? [row[key]] : [])));
    return environmentCoreRow(rules, byKey, secretKeys, keptId, withoutEnvironmentSecretValues(row), (text) => screenEnvironmentText(screenEnvironmentText(text, everywhere, WITHHELD), own, WITHHELD));
  };
  const shownId = (key: string | undefined): string | undefined => {
    const column = key === undefined ? undefined : byKey.get(key);
    return column?.shown === true ? column.id : undefined;
  };
  const data: EnvironmentReadData = {
    columns,
    rows: given.map(rowOf),
    keptId,
    asked: (result.asked ?? []).flatMap((key) => shownId(key) ?? []),
    assumptions: (result.assumptions ?? []).flatMap((entry) => {
      const column = shownId(entry.column);
      return column === undefined ? [] : [{ path: entry.path, written: entry.written, column, how: entry.how, score: entry.score }];
    })
  };
  if (result.coverage !== undefined) data.coverage = result.coverage;
  if (result.list !== undefined) data.list = result.list;
  if (result.conditions !== undefined) {
    data.conditions = {
      tested: result.conditions.tested.map((condition) => {
        const column = shownId(condition.column);
        // What a condition read of a column the model is not shown is not shown either.
        if (column === undefined) return { keptValues: condition.column === undefined ? (condition.keptValues ?? []) : [] };
        return { column, keptValues: condition.keptValues ?? [] };
      }),
      leftOut: result.conditions.leftOut.map((entry) => ({
        row: rowOf(entry.row),
        failed: entry.failed,
        ...(entry.position === undefined ? {} : { position: entry.position }),
        ...(entry.marks === undefined ? {} : { marks: entry.marks })
      }))
    };
  }
  return data;
}
