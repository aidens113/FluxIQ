import {
  serializeCanonicalJson, type ExtractDataGoalSpec, type GoalFilterExpr, type GoalSpec
} from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type { InferenceState } from "../inference/index.ts";
import { compareCodeUnits, type CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import {
  buildFieldAliasIndex, compareFieldValues, evaluateGoalPredicateValue,
  getEquivalentFieldKeys, normalizeFieldKey, type FieldAliasIndex
} from "./constraints.ts";
import {
  collectRecordTextValues, evaluateConceptMatchAcrossTexts, normalizeNumericValueForPredicate,
  resolveRecordFields, resolveRecordFieldValue, shouldDeferAlignedPriceKey, type ResolvedRecordField
} from "./extraction-field-match.ts";
import {
  resolveEmbeddedControlledVocabField, withEmbeddedControlledVocabFallbacks
} from "./field-match-extras.ts";
import { collectExtractGoals, findForEachGoal, tryShapeForEachOutputs } from "./for-each-shaping.ts";
import { extractRecordsFromWorkingMemory, type ExtractFromWorkingMemoryOptions } from "./record-synthesis.ts";
import { alignBatchSchema, type BatchSchemaAlignment } from "./schema-aligner.ts";
import { extractViewSummaryRecord } from "./view-summary-record.ts";

export {
  alignBatchSchema,
  extractRecordsFromWorkingMemory,
  extractViewSummaryRecord,
  resolveRecordFields,
  resolveRecordFieldValue
};
export type { BatchSchemaAlignment, ExtractFromWorkingMemoryOptions };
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
const MAX_MEMO_ENTRIES_PER_GOAL = 8;

type RowResolutionCache = {
  readonly registerBatch: (rows: readonly JsonObject[], alignment: BatchSchemaAlignment) => void;
  readonly getField: (record: JsonObject, field: string) => ResolvedRecordField;
  readonly getFields: (record: JsonObject, fields: readonly string[]) => ReadonlyMap<string, ResolvedRecordField>;
  readonly getProjected: (record: JsonObject) => JsonObject;
};

const isPresentResolvedValue = (value: JsonValue | undefined): value is JsonValue =>
  value !== undefined && value !== null && !(typeof value === "string" && value.trim().length === 0);

function resolveViaAlignment(
  record: JsonObject, field: string, alignment: BatchSchemaAlignment | undefined, aliasIndex?: FieldAliasIndex
): ResolvedRecordField | undefined {
  const hitKey = Object.hasOwn(record, field) && isPresentResolvedValue(record[field]) ? field : alignment?.fieldToKey.get(field);
  if (hitKey === undefined || !Object.hasOwn(record, hitKey) || !isPresentResolvedValue(record[hitKey])) return undefined;
  return shouldDeferAlignedPriceKey(record, field, hitKey, aliasIndex) ? undefined : { found: true, key: hitKey, value: record[hitKey] };
}

function resolveFieldsWithAlignment(
  record: JsonObject,
  fields: readonly string[],
  aliasIndex: FieldAliasIndex,
  alignment: BatchSchemaAlignment | undefined
): ReadonlyMap<string, ResolvedRecordField> {
  if (alignment === undefined) return resolveRecordFields(record, fields, aliasIndex);
  const out = new Map<string, ResolvedRecordField>();
  const usedKeys = new Set<string>();
  const pending: string[] = [];
  for (const field of fields) {
    if (out.has(field)) continue;
    const hit = resolveViaAlignment(record, field, alignment, aliasIndex) ?? resolveRecordFieldValue(record, field, aliasIndex, { skipUnlabeledCountFallback: true });
    if (hit.found) {
      out.set(field, hit);
      if (hit.key !== undefined) usedKeys.add(hit.key);
    } else pending.push(field);
  }
  for (const field of pending) {
    const hit = resolveRecordFieldValue(record, field, aliasIndex, { excludeKeys: usedKeys });
    out.set(field, hit);
    if (hit.found && hit.key !== undefined) usedKeys.add(hit.key);
  }
  return out;
}

function createRowResolutionCache(aliasIndex: FieldAliasIndex, goalFields: readonly string[]): RowResolutionCache {
  const alignmentByRow = new Map<JsonObject, BatchSchemaAlignment>();
  const singleFieldByRow = new Map<JsonObject, Map<string, ResolvedRecordField>>();
  const multiFieldsByRow = new Map<JsonObject, Map<readonly string[], ReadonlyMap<string, ResolvedRecordField>>>();
  const projectedByRow = new Map<JsonObject, JsonObject>();

  const registerBatch = (rows: readonly JsonObject[], alignment: BatchSchemaAlignment): void => {
    if (alignment.fieldToKey.size === 0) return;
    for (const row of rows) alignmentByRow.set(row, alignment);
  };

  const getField = (record: JsonObject, field: string): ResolvedRecordField => {
    let rowMap = singleFieldByRow.get(record);
    if (rowMap === undefined) singleFieldByRow.set(record, (rowMap = new Map()));
    let resolved = rowMap.get(field);
    if (resolved === undefined) {
      resolved = resolveViaAlignment(record, field, alignmentByRow.get(record), aliasIndex) ?? resolveRecordFieldValue(record, field, aliasIndex);
      if (!resolved.found) {
        const vocab = resolveEmbeddedControlledVocabField({
          record, equivKeys: getEquivalentFieldKeys(field, aliasIndex),
          resolveTitle: () => resolveRecordFieldValue(record, "title", aliasIndex)
        });
        if (vocab.found) resolved = vocab;
      }
      rowMap.set(field, resolved);
    }
    return resolved;
  };

  const getFields = (record: JsonObject, fields: readonly string[]): ReadonlyMap<string, ResolvedRecordField> => {
    let rowMap = multiFieldsByRow.get(record);
    if (rowMap === undefined) multiFieldsByRow.set(record, (rowMap = new Map()));
    let resolved = rowMap.get(fields);
    if (resolved === undefined) {
      resolved = withEmbeddedControlledVocabFallbacks(
        record, fields, resolveFieldsWithAlignment(record, fields, aliasIndex, alignmentByRow.get(record)),
        (field) => getEquivalentFieldKeys(field, aliasIndex),
        () => resolveRecordFieldValue(record, "title", aliasIndex)
      );
      rowMap.set(fields, resolved);
    }
    return resolved;
  };

  const getProjected = (record: JsonObject): JsonObject => {
    let projected = projectedByRow.get(record);
    if (projected !== undefined) return projected;
    const resolvedByField = getFields(record, goalFields);
    const out: Record<string, JsonValue> = {};
    for (const field of goalFields) {
      const resolved = resolvedByField.get(field);
      out[field] = resolved?.found && resolved.value !== undefined ? resolved.value : null;
    }
    projectedByRow.set(record, (projected = Object.freeze(out)));
    return projected;
  };

  return { registerBatch, getField, getFields, getProjected };
}

type CachedExtractionEntry = {
  readonly payloadsSnapshot: readonly JsonValue[];
  readonly inferenceState: InferenceState | undefined;
  readonly workingMemory: WorkingMemoryState | undefined;
  readonly kb: CompiledKnowledgeBase | undefined;
  readonly inputBindingsKey: string;
  readonly allowViewSummaryFallback: boolean;
  readonly result: ShapedExtractionResult;
};

const extractionResultMemo = new WeakMap<ExtractDataGoalSpec, CachedExtractionEntry[]>();

function computeInputBindingsKey(bindings: Readonly<Record<string, JsonValue>> | undefined): string {
  if (bindings === undefined) return "";
  const keys = Object.keys(bindings);
  if (keys.length === 0) return "";
  return serializeCanonicalJson(bindings);
}

function payloadsMatchSnapshot(
  payloads: readonly JsonValue[],
  snapshot: readonly JsonValue[]
): boolean {
  if (payloads.length !== snapshot.length) return false;
  for (let i = 0; i < payloads.length; i += 1) {
    if (payloads[i] !== snapshot[i]) return false;
  }
  return true;
}

function lookupMemoizedExtraction(
  goal: ExtractDataGoalSpec,
  payloads: readonly JsonValue[],
  input: ExtractAndShapeInput,
  inputBindingsKey: string
): ShapedExtractionResult | undefined {
  const entries = extractionResultMemo.get(goal);
  if (entries === undefined) return undefined;
  const allowSummary = input.allowViewSummaryFallback === true;
  for (const entry of entries) {
    if (
      entry.workingMemory === input.workingMemory &&
      entry.inferenceState === input.inferenceState &&
      entry.kb === input.kb &&
      entry.allowViewSummaryFallback === allowSummary &&
      entry.inputBindingsKey === inputBindingsKey &&
      payloadsMatchSnapshot(payloads, entry.payloadsSnapshot)
    ) {
      return entry.result;
    }
  }
  return undefined;
}

function storeMemoizedExtraction(
  goal: ExtractDataGoalSpec,
  payloads: readonly JsonValue[],
  input: ExtractAndShapeInput,
  inputBindingsKey: string,
  result: ShapedExtractionResult
): void {
  let entries = extractionResultMemo.get(goal);
  if (entries === undefined) {
    entries = [];
    extractionResultMemo.set(goal, entries);
  }
  if (entries.length >= MAX_MEMO_ENTRIES_PER_GOAL) entries.shift();
  entries.push({
    payloadsSnapshot: [...payloads],
    inferenceState: input.inferenceState,
    workingMemory: input.workingMemory,
    kb: input.kb,
    inputBindingsKey,
    allowViewSummaryFallback: input.allowViewSummaryFallback === true,
    result
  });
}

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

function collectPayloadData(payloads: readonly JsonValue[]): {
  readonly records: readonly JsonObject[];
  readonly batches: readonly (readonly JsonObject[])[];
  readonly batchesObserved: number;
  readonly hasPendingCoverageMore: boolean;
  readonly explicitCoverageMore?: boolean | undefined;
} {
  const records: JsonObject[] = [];
  const batches: JsonObject[][] = [];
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
      const rows: JsonObject[] = [];
      for (const entry of payload) {
        if (isJsonObject(entry)) {
          records.push(entry);
          rows.push(entry);
        }
      }
      if (rows.length > 0) batches.push(rows);
    } else if (isJsonObject(payload)) {
      batchesObserved += 1;
      if (Array.isArray(payload.rows)) {
        const rows: JsonObject[] = [];
        for (const row of payload.rows) {
          if (isJsonObject(row)) {
            const remapped = remapRowColumns(row, payload.columns);
            records.push(remapped);
            rows.push(remapped);
          }
        }
        if (rows.length > 0) batches.push(rows);
      } else {
        records.push(payload);
        batches.push([payload]);
      }
    }
  }
  return {
    records,
    batches,
    batchesObserved,
    hasPendingCoverageMore,
    ...(explicitCoverageMore !== undefined ? { explicitCoverageMore } : {})
  };
}

/** Flattens raw batch payloads (`JsonObject[]`, `{ rows, coverage, columns }`, or objects) and tracks batch count & `coverage.more`. */
export function collectPayloadRecords(payloads: readonly JsonValue[]): {
  readonly records: readonly JsonObject[];
  readonly batchesObserved: number;
  readonly hasPendingCoverageMore: boolean;
  readonly explicitCoverageMore?: boolean | undefined;
} {
  const { records, batchesObserved, hasPendingCoverageMore, explicitCoverageMore } = collectPayloadData(payloads);
  return {
    records,
    batchesObserved,
    hasPendingCoverageMore,
    ...(explicitCoverageMore !== undefined ? { explicitCoverageMore } : {})
  };
}

type FilterEvalOptions = {
  readonly aliasIndex?: FieldAliasIndex | undefined;
  readonly inputBindings?: Readonly<Record<string, JsonValue>> | undefined;
  readonly isSubtypeOf?: ((child: string, ancestor: string) => boolean) | undefined;
};

function evaluateFilterWithResolver(
  expr: GoalFilterExpr,
  record: JsonObject,
  options: FilterEvalOptions,
  resolveField: (row: JsonObject, field: string) => ResolvedRecordField
): boolean {
  if (expr.kind === "and") return expr.exprs.every((child) => evaluateFilterWithResolver(child, record, options, resolveField));
  if (expr.kind === "or") return expr.exprs.some((child) => evaluateFilterWithResolver(child, record, options, resolveField));
  if (expr.kind === "not") return !evaluateFilterWithResolver(expr.expr, record, options, resolveField);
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
    const resolved = resolveField(record, field);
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

/** Evaluates a recursive `GoalFilterExpr` (`and`, `or`, `not`, `predicate`) over one record. */
export function evaluateGoalFilterExpr(
  expr: GoalFilterExpr,
  record: JsonObject,
  options: FilterEvalOptions = {}
): boolean {
  return evaluateFilterWithResolver(
    expr,
    record,
    options,
    (row, field) => resolveRecordFieldValue(row, field, options.aliasIndex)
  );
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
  rowCache: RowResolutionCache
): { readonly records: readonly JsonObject[]; readonly changed: boolean } {
  if (wmRecords.length === 0) return { records: payloadRecords, changed: false };
  const findKey = (row: JsonObject): string | undefined => {
    for (const keyField of ENRICH_KEY_FIELDS) {
      const resolved = rowCache.getField(row, keyField);
      if (resolved.found && typeof resolved.value === "string") {
        return `${keyField}\u0000${String(normalizeDedupeValue(resolved.value))}`;
      }
    }
    return undefined;
  };
  const wmByKey = new Map<string, JsonObject>();
  for (const wmRow of wmRecords) {
    for (const keyField of ENRICH_KEY_FIELDS) {
      const resolved = rowCache.getField(wmRow, keyField);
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
      if (rowCache.getField(row, field).found) continue;
      const wmField = rowCache.getField(matchedWm, field);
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
  rowCache: RowResolutionCache
): { readonly records: readonly JsonObject[]; readonly removed: number } {
  const serialize = (record: JsonObject, fields: readonly string[]): string | undefined => {
    const resolvedByField = rowCache.getFields(record, fields);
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
  const seen = new Set<string>();
  const out: JsonObject[] = [];
  let removed = 0;
  const dedupeBy = goal.extraction?.dedupeBy;
  for (const record of records) {
    const key =
      (Array.isArray(dedupeBy) && dedupeBy.length > 0 ? serialize(record, dedupeBy) : undefined) ??
      (dedupeBy !== "all" ? serialize(record, goal.fields) : undefined) ??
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
  rowCache: RowResolutionCache
): readonly JsonObject[] {
  const sortConfig =
    goal.extraction?.sort ??
    (goal.select?.orderBy !== undefined ? { field: goal.select.orderBy, direction: goal.select.direction ?? ("asc" as const) } : undefined);
  if (sortConfig === undefined) return records;
  return records
    .map((record, originalIndex) => ({ record, originalIndex, resolved: rowCache.getField(record, sortConfig.field) }))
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
  optionalByField: readonly boolean[],
  rowCache: RowResolutionCache
): { readonly fieldCoverage: readonly FieldCoverageReport[]; readonly missingRequiredFields: readonly string[] } {
  const minCoverage = goal.extraction?.minFieldCoverage ?? DEFAULT_REQUIRED_COVERAGE;
  const resolvedRecords = records.map((record) => rowCache.getFields(record, goal.fields));
  const fieldCoverage: FieldCoverageReport[] = [];
  const missingRequiredFields: string[] = [];
  for (let i = 0; i < goal.fields.length; i += 1) {
    const field = goal.fields[i]!;
    const optional = optionalByField[i] ?? false;
    let presentCount = 0;
    for (const resolvedByField of resolvedRecords) {
      if (resolvedByField.get(field)?.found === true) presentCount += 1;
    }
    const totalCount = records.length;
    const coverage = totalCount > 0 ? presentCount / totalCount : 0;
    fieldCoverage.push(Object.freeze({ field, presentCount, totalCount, coverage, optional }));
    if (!optional && !(totalCount > 0 && (minCoverage === 0 || (presentCount > 0 && coverage >= minCoverage)))) {
      missingRequiredFields.push(field);
    }
  }
  return {
    fieldCoverage: Object.freeze(fieldCoverage),
    missingRequiredFields: Object.freeze(missingRequiredFields)
  };
}

/** Runs the full deterministic extraction pipeline: collect/fallback, dedupe, filter, sort, slice, coverage, and projection. */
export function extractAndShapeRecords(input: ExtractAndShapeInput): ShapedExtractionResult {
  const { goal, inferenceState, workingMemory } = input;
  const payloads = input.payloads ?? [];
  const inputBindingsKey = computeInputBindingsKey(input.inputBindings);
  const memoized = lookupMemoizedExtraction(goal, payloads, input, inputBindingsKey);
  if (memoized !== undefined) return memoized;

  const aliasIndex = buildFieldAliasIndex(inferenceState ?? (input.kb !== undefined ? { kb: input.kb } : undefined));
  const rowCache = createRowResolutionCache(aliasIndex, goal.fields);
  const optionalSet = new Set<string>();
  for (const opt of goal.extraction?.optionalFields ?? []) {
    for (const equiv of getEquivalentFieldKeys(opt, aliasIndex)) optionalSet.add(equiv);
  }
  const optionalByField = goal.fields.map((field) =>
    getEquivalentFieldKeys(field, aliasIndex).some((key) => optionalSet.has(key))
  );
  const requiredFields = goal.fields.filter((_, index) => !optionalByField[index]);
  const filterOptions = {
    aliasIndex,
    inputBindings: { ...(inferenceState?.inputBindings ?? {}), ...(goal.inputBindings ?? {}), ...(input.inputBindings ?? {}) },
    isSubtypeOf: inferenceState?.kb.isSubtypeOf ?? input.kb?.isSubtypeOf
  };
  const rowLimit = goal.extraction?.rowLimit ?? goal.select?.limit;
  const shapeRecords = (records: readonly JsonObject[]) => {
    const deduped = deduplicateRecords(records, goal, rowCache);
    const matchedRecords = deduped.records.filter((record) => {
      for (const c of goal.constraints ?? []) {
        const expr: GoalFilterExpr = {
          kind: "predicate", field: c.field, operator: c.operator, value: c.value,
          ...(c.targetFields !== undefined ? { targetFields: c.targetFields } : {}),
          ...(c.unit !== undefined ? { unit: c.unit } : {}),
          ...(c.valueKind !== undefined ? { valueKind: c.valueKind } : {})
        };
        if (!evaluateFilterWithResolver(expr, record, filterOptions, rowCache.getField)) return false;
      }
      return goal.filter !== undefined
        ? evaluateFilterWithResolver(goal.filter, record, filterOptions, rowCache.getField)
        : true;
    });
    const sortedRecords = sortRecords(matchedRecords, goal, rowCache);
    const coverage = computeFieldCoverage(
      matchedRecords.length > 0 ? matchedRecords : deduped.records,
      goal,
      optionalByField,
      rowCache
    );
    const slicedRecords = rowLimit !== undefined ? sortedRecords.slice(0, rowLimit) : sortedRecords;
    return { deduped, matchedRecords, sortedRecords, coverage, slicedRecords };
  };

  const payloadSummary = collectPayloadData(payloads);
  const alignmentFields = [...new Set([...goal.fields, ...collectFilterReferencedFields(goal)])];
  for (const batch of payloadSummary.batches) {
    rowCache.registerBatch(batch, alignBatchSchema(alignmentFields, batch, aliasIndex));
  }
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
      rowCache.registerBatch(synthesized, alignBatchSchema(alignmentFields, synthesized, aliasIndex));
      usedWorkingMemoryFallback = true;
    }
  }

  let shaped = shapeRecords(workingRecords);

  if (!usedWorkingMemoryFallback && payloadSummary.batches.length > 1 && requiredFields.length > 0) {
    // Heterogeneous multi-list reads on one view (e.g. sidebar TOC + main content) can dilute
    // coverage or prepend schema-mismatched rows; drop batches with 0 coverage on any required
    // field whenever the remaining batches satisfy all required fields.
    const batches = payloadSummary.batches;
    const nonZeroBatches = batches.filter((batch) => {
      const batchCoverage = computeFieldCoverage(batch, goal, optionalByField, rowCache);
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

  if (payloadSummary.records.length > 0 && workingMemory !== undefined) {
    const hasMissingRequired = shaped.coverage.missingRequiredFields.length > 0;
    const filterFields = shaped.matchedRecords.length === 0 ? collectFilterReferencedFields(goal) : [];
    const missingFilterFields = filterFields.filter((field) =>
      workingRecords.some((row) => !rowCache.getField(row, field).found)
    );
    if (hasMissingRequired || missingFilterFields.length > 0) {
      const enrichFields =
        missingFilterFields.length > 0
          ? [...new Set([...goal.fields, ...missingFilterFields])]
          : goal.fields;
      const wmRecords = extractRecordsFromWorkingMemory(workingMemory, inferenceState, wmOptions);
      const enriched = enrichPartialRecords(workingRecords, wmRecords, enrichFields, rowCache);
      if (enriched.changed) {
        workingRecords = enriched.records;
        usedWorkingMemoryFallback = true;
        shaped = shapeRecords(workingRecords);
      }
    }
  }

  const projectedRows = Object.freeze(shaped.slicedRecords.map((record) => rowCache.getProjected(record)));
  const projectedFilteredRows =
    shaped.slicedRecords.length === shaped.sortedRecords.length
      ? projectedRows
      : Object.freeze(shaped.sortedRecords.map((record) => rowCache.getProjected(record)));

  const result: ShapedExtractionResult = Object.freeze({
    columns: Object.freeze([...goal.fields]),
    rows: projectedRows,
    filteredRows: projectedFilteredRows,
    rawRecordCount: workingRecords.length,
    dedupedRecordCount: shaped.deduped.records.length,
    dedupedRemoved: shaped.deduped.removed,
    batchesObserved: payloadSummary.batchesObserved,
    fieldCoverage: shaped.coverage.fieldCoverage,
    missingRequiredFields: shaped.coverage.missingRequiredFields,
    hasPendingCoverageMore: payloadSummary.hasPendingCoverageMore,
    ...(payloadSummary.explicitCoverageMore !== undefined ? { explicitCoverageMore: payloadSummary.explicitCoverageMore } : {}),
    usedWorkingMemoryFallback
  });
  storeMemoizedExtraction(goal, payloads, input, inputBindingsKey, result);
  return result;
}

/** Shapes symbolic FluxNode outputs into a deduplicated, filtered, sorted, column-projected grid when extracting records. */
export function shapeSymbolicRunOutputs(
  dataReturned: readonly JsonValue[],
  context?: {
    readonly goal?: GoalSpec | undefined; readonly workingMemory?: WorkingMemoryState | undefined;
    readonly kb?: CompiledKnowledgeBase | undefined; readonly inputBindings?: JsonObject | undefined;
    readonly sourceDataEndIndex?: number | undefined;
  }
): JsonValue | undefined {
  const forEachGoal = findForEachGoal(context?.goal);
  if (forEachGoal !== undefined) {
    const aliasIndex = buildFieldAliasIndex(context?.kb !== undefined ? { kb: context.kb } : undefined);
    const merged = tryShapeForEachOutputs({ goal: forEachGoal, dataReturned, aliasIndex, sourceDataEndIndex: context?.sourceDataEndIndex });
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
