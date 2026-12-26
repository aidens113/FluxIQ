import type { ExtractDataGoalSpec, GoalFilterExpr, GoalSpec } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type { InferenceState } from "../inference/index.ts";
import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import {
  buildFieldAliasIndex,
  compareFieldValues,
  evaluateGoalPredicateValue,
  getEquivalentFieldKeys,
  normalizeFieldKey,
  type FieldAliasIndex
} from "./constraints.ts";
import {
  collectRecordTextValues,
  evaluateConceptMatchAcrossTexts,
  normalizeNumericValueForPredicate,
  resolveRecordFields,
  resolveRecordFieldValue
} from "./extraction-field-match.ts";
import { collectExtractGoals, findForEachGoal, tryShapeForEachOutputs } from "./for-each-shaping.ts";
import {
  extractRecordsFromWorkingMemory,
  type ExtractFromWorkingMemoryOptions
} from "./record-synthesis.ts";
import { extractViewSummaryRecord } from "./view-summary-record.ts";

export {
  extractRecordsFromWorkingMemory,
  extractViewSummaryRecord,
  resolveRecordFields,
  resolveRecordFieldValue
};
export type { ExtractFromWorkingMemoryOptions };
export type { ResolvedRecordField } from "./extraction-field-match.ts";

/** Per-column presence coverage measured over extracted records. */
export type FieldCoverageReport = {
  readonly field: string;
  readonly presentCount: number;
  readonly totalCount: number;
  readonly coverage: number;
  readonly optional: boolean;
};

/** Full shaped extraction output produced deterministically without LLM calls. */
export type ShapedExtractionResult = {
  readonly columns: readonly string[];
  readonly rows: readonly JsonObject[];
  readonly filteredRows: readonly JsonObject[];
  readonly rawRecordCount: number;
  readonly dedupedRecordCount: number;
  readonly dedupedRemoved: number;
  readonly batchesObserved: number;
  readonly fieldCoverage: readonly FieldCoverageReport[];
  readonly missingRequiredFields: readonly string[];
  readonly hasPendingCoverageMore: boolean;
  readonly explicitCoverageMore?: boolean | undefined;
  readonly usedWorkingMemoryFallback: boolean;
};

/** Inputs accepted by `extractAndShapeRecords`. */
export type ExtractAndShapeInput = {
  readonly goal: ExtractDataGoalSpec;
  readonly payloads?: readonly JsonValue[] | undefined;
  readonly inferenceState?: InferenceState | undefined;
  readonly workingMemory?: WorkingMemoryState | undefined;
  readonly kb?: CompiledKnowledgeBase | undefined;
  readonly inputBindings?: Readonly<Record<string, JsonValue>> | undefined;
  readonly allowViewSummaryFallback?: boolean | undefined;
};

const ENRICH_KEY_FIELDS = ["identifier", "resource_ref", "title"] as const;
const DEFAULT_REQUIRED_COVERAGE = 0.5;

const isJsonObject = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function normalizeDedupeValue(value: JsonValue | undefined): JsonValue {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value.trim().toLowerCase().replace(/\s+/g, " ");
  if (Array.isArray(value)) return value.map((item) => normalizeDedupeValue(item));
  if (!isJsonObject(value)) return value;
  const out: Record<string, JsonValue> = {};
  for (const key of Object.keys(value).sort(compareCodeUnits)) out[key] = normalizeDedupeValue(value[key]);
  return out;
}

function remapRowColumns(row: JsonObject, columns: JsonValue | undefined): JsonObject {
  if (!Array.isArray(columns)) return row;
  const remap = new Map<string, string>();
  for (const col of columns) {
    if (!isJsonObject(col)) continue;
    const targetName =
      typeof col.key === "string" && col.key.length > 0
        ? col.key
        : typeof col.label === "string" && col.label.length > 0
          ? col.label
          : typeof col.name === "string" && col.name.length > 0
            ? col.name
            : typeof col.header === "string" && col.header.length > 0
              ? col.header
              : undefined;
    if (typeof col.id === "string" && col.id.length > 0 && targetName !== undefined && col.id !== targetName) {
      remap.set(col.id, targetName);
    }
  }
  if (remap.size === 0) return row;
  const out: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(row)) {
    const targetKey = remap.get(key) ?? key;
    if (!Object.hasOwn(out, targetKey)) out[targetKey] = value;
  }
  return out;
}

/** Flattens raw batch payloads (`JsonObject[]`, `{ rows, coverage, columns }`, or objects) and tracks batch count & `coverage.more`. */
export function collectPayloadRecords(payloads: readonly JsonValue[]): {
  readonly records: readonly JsonObject[];
  readonly batchesObserved: number;
  readonly hasPendingCoverageMore: boolean;
  readonly explicitCoverageMore?: boolean | undefined;
} {
  const records: JsonObject[] = [];
  let batchesObserved = 0;
  let hasPendingCoverageMore = false;
  let explicitCoverageMore: boolean | undefined;
  for (let index = payloads.length - 1; index >= 0; index -= 1) {
    const payload = payloads[index];
    if (isJsonObject(payload) && isJsonObject(payload.coverage) && typeof payload.coverage.more === "boolean") {
      hasPendingCoverageMore = payload.coverage.more;
      explicitCoverageMore = payload.coverage.more;
      break;
    }
  }
  for (const payload of payloads) {
    if (Array.isArray(payload)) {
      batchesObserved += 1;
      for (const entry of payload) if (isJsonObject(entry)) records.push(entry);
    } else if (isJsonObject(payload)) {
      batchesObserved += 1;
      if (Array.isArray(payload.rows)) {
        for (const row of payload.rows) if (isJsonObject(row)) records.push(remapRowColumns(row, payload.columns));
      } else {
        records.push(payload);
      }
    }
  }
  return {
    records,
    batchesObserved,
    hasPendingCoverageMore,
    ...(explicitCoverageMore !== undefined ? { explicitCoverageMore } : {})
  };
}

/** Evaluates a recursive `GoalFilterExpr` (`and`, `or`, `not`, `predicate`) over one record. */
export function evaluateGoalFilterExpr(
  expr: GoalFilterExpr,
  record: JsonObject,
  options: {
    readonly aliasIndex?: FieldAliasIndex | undefined;
    readonly inputBindings?: Readonly<Record<string, JsonValue>> | undefined;
    readonly isSubtypeOf?: ((child: string, ancestor: string) => boolean) | undefined;
  } = {}
): boolean {
  if (expr.kind === "and") return expr.exprs.every((child) => evaluateGoalFilterExpr(child, record, options));
  if (expr.kind === "or") return expr.exprs.some((child) => evaluateGoalFilterExpr(child, record, options));
  if (expr.kind === "not") return !evaluateGoalFilterExpr(expr.expr, record, options);
  const bindings = options.inputBindings ?? {};
  const expected =
    expr.value.kind === "literal"
      ? expr.value.value
      : expr.value.kind === "nodeId"
        ? expr.value.nodeId
        : Object.hasOwn(bindings, expr.value.name) ? bindings[expr.value.name] : undefined;
  if (expected === undefined) return false;
  const hasExplicitTargets = expr.targetFields !== undefined && expr.targetFields.length > 0;
  const fields: readonly string[] =
    expr.targetFields !== undefined && expr.targetFields.length > 0
      ? expr.targetFields
      : [expr.field];
  const presentValues: JsonValue[] = [];
  for (const field of fields) {
    const resolved = resolveRecordFieldValue(record, field, options.aliasIndex);
    if (resolved.found && resolved.value !== undefined) {
      presentValues.push(normalizeNumericValueForPredicate(resolved.value, expr, expected));
    }
  }
  if (
    expr.field === "label" &&
    !hasExplicitTargets &&
    (expr.operator === "contains" || expr.operator === "matches_concept")
  ) {
    for (const text of collectRecordTextValues(record)) {
      if (!presentValues.includes(text)) presentValues.push(text);
    }
  }
  if (presentValues.length === 0) return false;
  if (expr.operator === "neq") {
    return presentValues.every((value) => evaluateGoalPredicateValue(expr, value, expected, options.isSubtypeOf));
  }
  if (presentValues.some((value) => evaluateGoalPredicateValue(expr, value, expected, options.isSubtypeOf))) {
    return true;
  }
  if (expr.operator === "matches_concept" && typeof expected === "string") {
    const stringValues = presentValues.filter((value): value is string => typeof value === "string");
    return evaluateConceptMatchAcrossTexts(stringValues, expected, options.isSubtypeOf);
  }
  return false;
}

function collectFilterExprFields(expr: GoalFilterExpr, out: Set<string>): void {
  if (expr.kind === "and" || expr.kind === "or") {
    for (const child of expr.exprs) collectFilterExprFields(child, out);
    return;
  }
  if (expr.kind === "not") {
    collectFilterExprFields(expr.expr, out);
    return;
  }
  if (expr.targetFields !== undefined && expr.targetFields.length > 0) {
    for (const field of expr.targetFields) out.add(field);
  } else {
    out.add(expr.field);
  }
}

function collectFilterReferencedFields(goal: ExtractDataGoalSpec): readonly string[] {
  const fields = new Set<string>();
  for (const constraint of goal.constraints ?? []) {
    if (constraint.targetFields !== undefined && constraint.targetFields.length > 0) {
      for (const field of constraint.targetFields) fields.add(field);
    } else {
      fields.add(constraint.field);
    }
  }
  if (goal.filter !== undefined) {
    collectFilterExprFields(goal.filter, fields);
  }
  return [...fields];
}

function enrichPartialRecords(
  payloadRecords: readonly JsonObject[],
  wmRecords: readonly JsonObject[],
  requestedFields: readonly string[],
  aliasIndex: FieldAliasIndex
): { readonly records: readonly JsonObject[]; readonly changed: boolean } {
  if (wmRecords.length === 0) return { records: payloadRecords, changed: false };
  const findKey = (row: JsonObject): string | undefined => {
    for (const keyField of ENRICH_KEY_FIELDS) {
      const resolved = resolveRecordFieldValue(row, keyField, aliasIndex);
      if (resolved.found && typeof resolved.value === "string") {
        return `${keyField}\u0000${String(normalizeDedupeValue(resolved.value))}`;
      }
    }
    return undefined;
  };
  const wmByKey = new Map<string, JsonObject>();
  for (const wmRow of wmRecords) {
    for (const keyField of ENRICH_KEY_FIELDS) {
      const resolved = resolveRecordFieldValue(wmRow, keyField, aliasIndex);
      if (resolved.found && typeof resolved.value === "string") {
        const lookup = `${keyField}\u0000${String(normalizeDedupeValue(resolved.value))}`;
        if (!wmByKey.has(lookup)) wmByKey.set(lookup, wmRow);
      }
    }
  }
  let changed = false;
  const out = payloadRecords.map((row) => {
    const key = findKey(row);
    const matchedWm = key !== undefined ? wmByKey.get(key) : undefined;
    if (matchedWm === undefined) return row;
    let merged: Record<string, JsonValue> | undefined;
    for (const field of requestedFields) {
      if (resolveRecordFieldValue(row, field, aliasIndex).found) continue;
      const wmField = resolveRecordFieldValue(matchedWm, field, aliasIndex);
      if (wmField.found && wmField.value !== undefined) {
        merged ??= { ...row };
        merged[field] = wmField.value;
        changed = true;
      }
    }
    return merged ?? row;
  });
  return { records: changed ? out : payloadRecords, changed };
}

function deduplicateRecords(
  records: readonly JsonObject[],
  goal: ExtractDataGoalSpec,
  aliasIndex: FieldAliasIndex
): { readonly records: readonly JsonObject[]; readonly removed: number } {
  const serialize = (fields: readonly string[]): string | undefined => {
    const resolvedByField = resolveRecordFields(currentRecord, fields, aliasIndex);
    let hasValue = false;
    const entries = fields
      .map((field) => {
        const resolved = resolvedByField.get(field);
        if (resolved?.found && resolved.value !== undefined) {
          hasValue = true;
          return [normalizeFieldKey(field), normalizeDedupeValue(resolved.value)] as const;
        }
        return [normalizeFieldKey(field), null] as const;
      })
      .sort(([left], [right]) => compareCodeUnits(left, right));
    return hasValue ? JSON.stringify(entries) : undefined;
  };
  let currentRecord: JsonObject = {};
  const seen = new Set<string>();
  const out: JsonObject[] = [];
  let removed = 0;
  const dedupeBy = goal.extraction?.dedupeBy;
  for (const record of records) {
    currentRecord = record;
    const key =
      (Array.isArray(dedupeBy) && dedupeBy.length > 0 ? serialize(dedupeBy) : undefined) ??
      (dedupeBy !== "all" ? serialize(goal.fields) : undefined) ??
      JSON.stringify(Object.keys(record).sort(compareCodeUnits).map((k) => [normalizeFieldKey(k), normalizeDedupeValue(record[k])] as const));
    if (seen.has(key)) removed += 1;
    else {
      seen.add(key);
      out.push(record);
    }
  }
  return { records: out, removed };
}

function sortRecords(
  records: readonly JsonObject[],
  goal: ExtractDataGoalSpec,
  aliasIndex: FieldAliasIndex
): readonly JsonObject[] {
  const sortConfig =
    goal.extraction?.sort ??
    (goal.select?.orderBy !== undefined ? { field: goal.select.orderBy, direction: goal.select.direction ?? ("asc" as const) } : undefined);
  if (sortConfig === undefined) return records;
  return records
    .map((record, originalIndex) => ({ record, originalIndex, resolved: resolveRecordFieldValue(record, sortConfig.field, aliasIndex) }))
    .sort((left, right) => {
      const lp = left.resolved.found && left.resolved.value !== undefined;
      const rp = right.resolved.found && right.resolved.value !== undefined;
      if (!lp && !rp) return left.originalIndex - right.originalIndex;
      if (!lp) return 1;
      if (!rp) return -1;
      const cmp = compareFieldValues(left.resolved.value!, right.resolved.value!);
      return cmp !== 0 ? (sortConfig.direction === "desc" ? -cmp : cmp) : left.originalIndex - right.originalIndex;
    })
    .map((entry) => entry.record);
}

function computeFieldCoverage(
  records: readonly JsonObject[],
  goal: ExtractDataGoalSpec,
  aliasIndex: FieldAliasIndex
): { readonly fieldCoverage: readonly FieldCoverageReport[]; readonly missingRequiredFields: readonly string[] } {
  const optionalSet = new Set<string>();
  for (const opt of goal.extraction?.optionalFields ?? []) {
    for (const equiv of getEquivalentFieldKeys(opt, aliasIndex)) optionalSet.add(equiv);
  }
  const minCoverage = goal.extraction?.minFieldCoverage ?? DEFAULT_REQUIRED_COVERAGE;
  const resolvedRecords = records.map((record) => resolveRecordFields(record, goal.fields, aliasIndex));
  const fieldCoverage: FieldCoverageReport[] = [];
  const missingRequiredFields: string[] = [];
  for (const field of goal.fields) {
    const optional = getEquivalentFieldKeys(field, aliasIndex).some((key) => optionalSet.has(key));
    let presentCount = 0;
    for (const resolvedByField of resolvedRecords) {
      if (resolvedByField.get(field)?.found === true) presentCount += 1;
    }
    const totalCount = records.length;
    const coverage = totalCount > 0 ? presentCount / totalCount : 0;
    fieldCoverage.push({ field, presentCount, totalCount, coverage, optional });
    if (!optional && !(totalCount > 0 && (minCoverage === 0 || (presentCount > 0 && coverage >= minCoverage)))) {
      missingRequiredFields.push(field);
    }
  }
  return { fieldCoverage, missingRequiredFields };
}

function projectRecord(record: JsonObject, fields: readonly string[], aliasIndex: FieldAliasIndex): JsonObject {
  const resolvedByField = resolveRecordFields(record, fields, aliasIndex);
  const projected: Record<string, JsonValue> = {};
  for (const field of fields) {
    const resolved = resolvedByField.get(field);
    projected[field] = resolved?.found && resolved.value !== undefined ? resolved.value : null;
  }
  return projected;
}

function collectPayloadBatches(payloads: readonly JsonValue[]): readonly (readonly JsonObject[])[] {
  const batches: JsonObject[][] = [];
  for (const payload of payloads) {
    if (Array.isArray(payload)) {
      const rows: JsonObject[] = [];
      for (const entry of payload) if (isJsonObject(entry)) rows.push(entry);
      if (rows.length > 0) batches.push(rows);
    } else if (isJsonObject(payload)) {
      if (Array.isArray(payload.rows)) {
        const rows: JsonObject[] = [];
        for (const row of payload.rows) if (isJsonObject(row)) rows.push(remapRowColumns(row, payload.columns));
        if (rows.length > 0) batches.push(rows);
      } else {
        batches.push([payload]);
      }
    }
  }
  return batches;
}

/** Runs the full deterministic extraction pipeline: collect/fallback, dedupe, filter, sort, slice, coverage, and projection. */
export function extractAndShapeRecords(input: ExtractAndShapeInput): ShapedExtractionResult {
  const { goal, inferenceState, workingMemory } = input;
  const aliasIndex = buildFieldAliasIndex(inferenceState ?? (input.kb !== undefined ? { kb: input.kb } : undefined));
  const filterOptions = {
    aliasIndex,
    inputBindings: { ...(inferenceState?.inputBindings ?? {}), ...(goal.inputBindings ?? {}), ...(input.inputBindings ?? {}) },
    isSubtypeOf: inferenceState?.kb.isSubtypeOf ?? input.kb?.isSubtypeOf
  };
  const rowLimit = goal.extraction?.rowLimit ?? goal.select?.limit;
  const shapeRecords = (records: readonly JsonObject[]) => {
    const deduped = deduplicateRecords(records, goal, aliasIndex);
    const matchedRecords = deduped.records.filter((record) => {
      for (const c of goal.constraints ?? []) {
        const expr: GoalFilterExpr = {
          kind: "predicate", field: c.field, operator: c.operator, value: c.value,
          ...(c.targetFields !== undefined ? { targetFields: c.targetFields } : {}),
          ...(c.unit !== undefined ? { unit: c.unit } : {}),
          ...(c.valueKind !== undefined ? { valueKind: c.valueKind } : {})
        };
        if (!evaluateGoalFilterExpr(expr, record, filterOptions)) return false;
      }
      return goal.filter !== undefined ? evaluateGoalFilterExpr(goal.filter, record, filterOptions) : true;
    });
    const sortedRecords = sortRecords(matchedRecords, goal, aliasIndex);
    const coverage = computeFieldCoverage(matchedRecords.length > 0 ? matchedRecords : deduped.records, goal, aliasIndex);
    const slicedRecords = rowLimit !== undefined ? sortedRecords.slice(0, rowLimit) : sortedRecords;
    return { deduped, matchedRecords, sortedRecords, coverage, slicedRecords };
  };

  const payloadSummary = collectPayloadRecords(input.payloads ?? []);
  let workingRecords: readonly JsonObject[] = payloadSummary.records;
  let usedWorkingMemoryFallback = false;
  const wmOptions: ExtractFromWorkingMemoryOptions = {
    sourceHint: goal.extraction?.sourceHint,
    aliasIndex,
    requestedFields: goal.fields
  };

  if (workingRecords.length === 0 && workingMemory !== undefined) {
    const synthOptions: ExtractFromWorkingMemoryOptions =
      input.allowViewSummaryFallback === true ? { ...wmOptions, allowViewSummaryFallback: true } : wmOptions;
    const synthesized = extractRecordsFromWorkingMemory(workingMemory, inferenceState, synthOptions);
    if (synthesized.length > 0) {
      workingRecords = synthesized;
      usedWorkingMemoryFallback = true;
    }
  }

  let shaped = shapeRecords(workingRecords);

  if (!usedWorkingMemoryFallback && (input.payloads?.length ?? 0) > 1) {
    // Heterogeneous multi-list reads on one view (e.g. sidebar TOC + main content) can dilute
    // coverage or prepend schema-mismatched rows; drop batches with 0 coverage on any required
    // field whenever the remaining batches satisfy all required fields.
    const batches = collectPayloadBatches(input.payloads ?? []);
    if (batches.length > 1) {
      const optionalSet = new Set<string>();
      for (const opt of goal.extraction?.optionalFields ?? []) {
        for (const equiv of getEquivalentFieldKeys(opt, aliasIndex)) optionalSet.add(equiv);
      }
      const requiredFields = goal.fields.filter(
        (field) => !getEquivalentFieldKeys(field, aliasIndex).some((key) => optionalSet.has(key))
      );
      if (requiredFields.length > 0) {
        const nonZeroBatches = batches.filter((batch) => {
          const batchCoverage = computeFieldCoverage(batch, goal, aliasIndex);
          return requiredFields.every((reqField) => {
            const report = batchCoverage.fieldCoverage.find((entry) => entry.field === reqField);
            return report !== undefined && report.presentCount > 0;
          });
        });
        if (nonZeroBatches.length > 0 && nonZeroBatches.length < batches.length) {
          const candidateRecords = nonZeroBatches.flat();
          const candidateShaped = shapeRecords(candidateRecords);
          const improved =
            candidateShaped.coverage.missingRequiredFields.length < shaped.coverage.missingRequiredFields.length ||
            (shaped.coverage.missingRequiredFields.length === 0 &&
              candidateShaped.coverage.missingRequiredFields.length === 0 &&
              candidateShaped.matchedRecords.length > 0);
          if (improved) {
            workingRecords = candidateRecords;
            shaped = candidateShaped;
          }
        }
      }
    }
  }

  if (payloadSummary.records.length > 0 && workingMemory !== undefined) {
    const hasMissingRequired = shaped.coverage.missingRequiredFields.length > 0;
    const filterFields = shaped.matchedRecords.length === 0 ? collectFilterReferencedFields(goal) : [];
    const missingFilterFields = filterFields.filter((field) =>
      workingRecords.some((row) => !resolveRecordFieldValue(row, field, aliasIndex).found)
    );
    if (hasMissingRequired || missingFilterFields.length > 0) {
      const enrichFields =
        missingFilterFields.length > 0
          ? [...new Set([...goal.fields, ...missingFilterFields])]
          : goal.fields;
      const wmRecords = extractRecordsFromWorkingMemory(workingMemory, inferenceState, wmOptions);
      const enriched = enrichPartialRecords(workingRecords, wmRecords, enrichFields, aliasIndex);
      if (enriched.changed) {
        workingRecords = enriched.records;
        usedWorkingMemoryFallback = true;
        shaped = shapeRecords(workingRecords);
      }
    }
  }

  return {
    columns: [...goal.fields],
    rows: shaped.slicedRecords.map((record) => projectRecord(record, goal.fields, aliasIndex)),
    filteredRows: shaped.sortedRecords.map((record) => projectRecord(record, goal.fields, aliasIndex)),
    rawRecordCount: workingRecords.length,
    dedupedRecordCount: shaped.deduped.records.length,
    dedupedRemoved: shaped.deduped.removed,
    batchesObserved: payloadSummary.batchesObserved,
    fieldCoverage: shaped.coverage.fieldCoverage,
    missingRequiredFields: shaped.coverage.missingRequiredFields,
    hasPendingCoverageMore: payloadSummary.hasPendingCoverageMore,
    ...(payloadSummary.explicitCoverageMore !== undefined ? { explicitCoverageMore: payloadSummary.explicitCoverageMore } : {}),
    usedWorkingMemoryFallback
  };
}

/** Shapes symbolic FluxNode outputs into a deduplicated, filtered, sorted, column-projected grid when extracting records. */
export function shapeSymbolicRunOutputs(
  dataReturned: readonly JsonValue[],
  context?: {
    readonly goal?: GoalSpec | undefined; readonly workingMemory?: WorkingMemoryState | undefined;
    readonly kb?: CompiledKnowledgeBase | undefined; readonly inputBindings?: JsonObject | undefined;
  }
): JsonValue | undefined {
  const forEachGoal = findForEachGoal(context?.goal);
  if (forEachGoal !== undefined) {
    const aliasIndex = buildFieldAliasIndex(context?.kb !== undefined ? { kb: context.kb } : undefined);
    const merged = tryShapeForEachOutputs({ goal: forEachGoal, dataReturned, aliasIndex });
    if (merged !== undefined) return merged;
  }
  const extractGoals = collectExtractGoals(context?.goal);
  if (extractGoals.length > 0) {
    const candidates = extractGoals.map((extractGoal) => extractAndShapeRecords({
      goal: extractGoal, payloads: dataReturned, workingMemory: context?.workingMemory, kb: context?.kb, inputBindings: context?.inputBindings
    }));
    const shaped = candidates.find((entry) => entry.rows.length > 0) ?? candidates[0]!;
    if (shaped.rows.length === 0 && dataReturned.length === 0) return undefined;
    return {
      columns: [...shaped.columns], rows: shaped.rows.map((row) => structuredClone(row)),
      totalRows: shaped.filteredRows.length, rawRecordCount: shaped.rawRecordCount,
      dedupedRemoved: shaped.dedupedRemoved, batchesRead: shaped.batchesObserved
    };
  }
  if (dataReturned.length === 0) return undefined;
  if (dataReturned.length === 1) return structuredClone(dataReturned[0]);
  return { records: dataReturned.map((item) => structuredClone(item)) };
}
