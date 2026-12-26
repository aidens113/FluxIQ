import type { ExtractDataGoalSpec, ForEachGoalSpec, GoalSpec } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { getEquivalentFieldKeys, type FieldAliasIndex } from "./constraints.ts";
import { sortRecordsLocally } from "./sort-fallback.ts";

const isJsonObject = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function extractRowsFromPayload(payload: JsonValue): readonly JsonObject[] {
  if (Array.isArray(payload)) return payload.filter(isJsonObject);
  if (isJsonObject(payload)) {
    if (Array.isArray(payload.rows)) return payload.rows.filter(isJsonObject);
    return [payload];
  }
  return [];
}

function recordHasAnyField(
  record: JsonObject,
  fields: readonly string[],
  aliasIndex: FieldAliasIndex | undefined
): boolean {
  const keys = new Set<string>();
  for (const key of Object.keys(record)) {
    for (const equiv of getEquivalentFieldKeys(key, aliasIndex)) keys.add(equiv);
  }
  for (const field of fields) {
    for (const equiv of getEquivalentFieldKeys(field, aliasIndex)) {
      if (keys.has(equiv)) return true;
    }
  }
  return false;
}

/** Finds the innermost active `for_each` goal (top-level or trailing step of a `sequence`). */
export function findForEachGoal(goal: GoalSpec | undefined): ForEachGoalSpec | undefined {
  if (goal === undefined) return undefined;
  if (goal.kind === "for_each") return goal;
  if (goal.kind === "sequence") {
    for (let index = goal.steps.length - 1; index >= 0; index -= 1) {
      const found = findForEachGoal(goal.steps[index]);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/** Finds target `extract_data` goals for top-level, trailing `sequence`, `any_of`, or `for_each`. */
export function collectExtractGoals(goal: GoalSpec | undefined): readonly ExtractDataGoalSpec[] {
  if (goal === undefined) return [];
  if (goal.kind === "extract_data") return [goal];
  if (goal.kind === "sequence") {
    for (let index = goal.steps.length - 1; index >= 0; index -= 1) {
      const found = collectExtractGoals(goal.steps[index]);
      if (found.length > 0) return found;
    }
    return [];
  }
  if (goal.kind === "any_of") return goal.alternatives.flatMap((alt) => collectExtractGoals(alt));
  return goal.kind === "for_each" ? collectExtractGoals(goal.itemGoal) : [];
}

/**
 * Merges `for_each` source rows with subsequent per-item detail payloads when `source` and
 * `itemGoal` carry distinct column sets, emitting combined multi-column rows without phantom nulls.
 * Returns `undefined` when payloads do not cleanly split into source + detail records.
 */
export function tryShapeForEachOutputs(params: {
  readonly goal: ForEachGoalSpec;
  readonly dataReturned: readonly JsonValue[];
  readonly aliasIndex?: FieldAliasIndex | undefined;
}): JsonValue | undefined {
  const { goal, dataReturned, aliasIndex } = params;
  if (dataReturned.length < 2 || goal.itemGoal.kind !== "extract_data") return undefined;

  const sourceFields = goal.source.fields;
  const itemFields = goal.itemGoal.fields;
  const sourceFieldKeys = new Set<string>();
  for (const field of sourceFields) {
    for (const equiv of getEquivalentFieldKeys(field, aliasIndex)) sourceFieldKeys.add(equiv);
  }
  const itemOnlyFields = itemFields.filter(
    (field) => !getEquivalentFieldKeys(field, aliasIndex).some((equiv) => sourceFieldKeys.has(equiv))
  );
  if (itemOnlyFields.length === 0) return undefined;

  // Partition leading source batch(es) (having source fields & lacking item-only fields)
  // from trailing per-item detail payload(s) (carrying item-only fields).
  let splitIndex = 0;
  for (let idx = 0; idx < dataReturned.length; idx += 1) {
    const rows = extractRowsFromPayload(dataReturned[idx]!);
    if (rows.length === 0) return undefined;
    const hasItemOnly = rows.some((row) => recordHasAnyField(row, itemOnlyFields, aliasIndex));
    if (hasItemOnly) break;
    if (!rows.some((row) => recordHasAnyField(row, sourceFields, aliasIndex))) return undefined;
    splitIndex = idx + 1;
  }
  if (splitIndex === 0 || splitIndex >= dataReturned.length) return undefined;

  const rawSourceRows = dataReturned.slice(0, splitIndex).flatMap(extractRowsFromPayload);
  const sourceRows = sortRecordsLocally(rawSourceRows, goal.source.extraction?.sort, aliasIndex);
  const detailPayloads = dataReturned.slice(splitIndex);
  const targetLimit = goal.limit ?? goal.source.extraction?.rowLimit;
  const selectedSourceRows = targetLimit !== undefined ? sourceRows.slice(0, targetLimit) : sourceRows;
  if (selectedSourceRows.length === 0) return undefined;

  const mergedColumns = [...sourceFields, ...itemOnlyFields];
  const mergedRows: JsonObject[] = [];
  const count = Math.min(selectedSourceRows.length, detailPayloads.length);
  for (let idx = 0; idx < count; idx += 1) {
    const base = selectedSourceRows[idx]!;
    const detailRows = extractRowsFromPayload(detailPayloads[idx]!);
    const detail = detailRows[0] ?? {};
    const combined: Record<string, JsonValue> = { ...base };
    for (const [key, value] of Object.entries(detail)) {
      if (!Object.hasOwn(combined, key) || combined[key] === null || combined[key] === undefined) {
        combined[key] = value;
      }
    }
    const projected: Record<string, JsonValue> = {};
    for (const col of mergedColumns) {
      let resolved: JsonValue | undefined;
      for (const equiv of getEquivalentFieldKeys(col, aliasIndex)) {
        const directKey = Object.keys(combined).find((k) =>
          getEquivalentFieldKeys(k, aliasIndex).includes(equiv)
        );
        if (directKey !== undefined && combined[directKey] !== undefined) {
          resolved = combined[directKey];
          break;
        }
      }
      projected[col] = resolved ?? null;
    }
    mergedRows.push(projected);
  }

  return {
    columns: mergedColumns,
    rows: mergedRows,
    totalRows: mergedRows.length,
    rawRecordCount: sourceRows.length + detailPayloads.length,
    dedupedRemoved: 0,
    batchesRead: splitIndex
  };
}
