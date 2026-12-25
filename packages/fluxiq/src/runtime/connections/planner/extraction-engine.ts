import type { ExtractDataGoalSpec, FactTerm, GoalFilterExpr, GoalSpec } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { analyzeText } from "../grounding/index.ts";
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
import { collectExtractGoals, findForEachGoal, tryShapeForEachOutputs } from "./for-each-shaping.ts";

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
};

/** Options for synthesizing structured records directly from working memory. */
export type ExtractFromWorkingMemoryOptions = {
  readonly sourceHint?: string | undefined;
  readonly aliasIndex?: FieldAliasIndex | undefined;
  readonly requestedFields?: readonly string[] | undefined;
};

const STRUCTURAL_ATTRIBUTES = new Set<string>([
  "role", "kind", "type", "nodeType", "node_type", "rowIndex", "row_index", "rowindex", "colIndex", "col_index", "colindex",
  "rowspan", "rowSpan", "row_span", "colspan", "colSpan", "col_span", "header", "headerText", "header_text", "columnHeader", "column_header"
]);
const PREFERRED_TEXT_ATTRIBUTES = ["text", "label", "title", "name", "value", "content", "display", "caption", "description", "summary"] as const;
const TITLE_ROLES = new Set<string>(["title", "heading", "item_title", "record_title", "header"]);
const ENRICH_KEY_FIELDS = ["identifier", "resource_ref", "title"] as const;
const DEFAULT_REQUIRED_COVERAGE = 0.5;
const SCALAR_OBS_FIELD: Readonly<Record<string, string>> = {
  parsed_currency: "price", parsed_rating: "rating", parsed_percent: "percent", parsed_date: "date",
  parsed_datetime: "datetime", parsed_duration: "duration", parsed_relative_time: "relative_time", parsed_abbreviated_number: "metric_value"
};
const DERIVED_SCALAR_FIELD: Readonly<Record<string, string>> = {
  container_price: "price", container_rating: "rating", record_date: "date",
  record_duration: "duration", record_relative_time: "relative_time", record_title: "title", item_label: "title"
};

const isJsonObject = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isPresentValue = (value: JsonValue | undefined): boolean =>
  value !== undefined && value !== null && !(typeof value === "string" && value.trim().length === 0);
const termString = (term: FactTerm | undefined): string | undefined =>
  term?.kind === "literal" && typeof term.value === "string" ? term.value : term?.kind === "nodeId" ? term.nodeId : undefined;
const termNumber = (term: FactTerm | undefined): number | undefined =>
  term?.kind === "literal" && typeof term.value === "number" && Number.isFinite(term.value)
    ? term.value
    : term?.kind === "literal" && typeof term.value === "string" && /^\d+$/.test(term.value) ? Number(term.value) : undefined;

function pushToMapList<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing !== undefined) existing.push(value);
  else map.set(key, [value]);
}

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

/** Resolves a field value on a record using exact, normalized, parenthetical-stripped, and alias keys. */
export function resolveRecordFieldValue(
  record: JsonObject,
  field: string,
  aliasIndex?: FieldAliasIndex
): { readonly found: boolean; readonly key?: string; readonly value?: JsonValue } {
  if (Object.hasOwn(record, field)) {
    const direct = record[field];
    if (direct !== undefined && isPresentValue(direct)) {
      return { found: true, key: field, value: direct };
    }
  }
  const normalizedEntries = new Map<string, { readonly key: string; readonly value: JsonValue }>();
  for (const [key, value] of Object.entries(record)) {
    if (!isPresentValue(value)) continue;
    const norm = normalizeFieldKey(key);
    if (norm.length > 0 && !normalizedEntries.has(norm)) normalizedEntries.set(norm, { key, value });
    const stripped = normalizeFieldKey(key.replace(/\s*\([^)]*\)\s*$/, ""));
    if (stripped.length > 0 && stripped !== norm && !normalizedEntries.has(stripped)) {
      normalizedEntries.set(stripped, { key, value });
    }
  }
  for (const equiv of getEquivalentFieldKeys(field, aliasIndex)) {
    const match = normalizedEntries.get(equiv);
    if (match !== undefined) return { found: true, key: match.key, value: match.value };
  }
  return { found: false };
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
  const fields = expr.targetFields !== undefined && expr.targetFields.length > 0 ? expr.targetFields : [expr.field];
  const presentValues: JsonValue[] = [];
  for (const field of fields) {
    const resolved = resolveRecordFieldValue(record, field, options.aliasIndex);
    if (resolved.found && resolved.value !== undefined) presentValues.push(resolved.value);
  }
  if (presentValues.length === 0) return false;
  return expr.operator === "neq"
    ? presentValues.every((value) => evaluateGoalPredicateValue(expr, value, expected, options.isSubtypeOf))
    : presentValues.some((value) => evaluateGoalPredicateValue(expr, value, expected, options.isSubtypeOf));
}

function collectSubtreeNodeIds(workingMemory: WorkingMemoryState, rootNodeId: string): readonly string[] {
  const ordered: string[] = [];
  const stack: string[] = [rootNodeId];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined || seen.has(current)) continue;
    seen.add(current);
    ordered.push(current);
    const node = workingMemory.nodes.get(current);
    if (node === undefined) continue;
    for (let index = node.childIds.length - 1; index >= 0; index -= 1) {
      const childId = node.childIds[index];
      if (childId !== undefined) stack.push(childId);
    }
  }
  return ordered;
}

function extractNodeSubtreeText(workingMemory: WorkingMemoryState, rootNodeId: string): JsonValue | undefined {
  const root = workingMemory.nodes.get(rootNodeId);
  if (root === undefined) return undefined;
  for (const attr of PREFERRED_TEXT_ATTRIBUTES) {
    const direct = root.attributes[attr];
    if (typeof direct === "number" || typeof direct === "boolean") return direct;
    if (typeof direct === "string" && direct.trim().length > 0) return direct.trim().replace(/\s+/g, " ");
  }
  const parts: string[] = [];
  for (const nodeId of collectSubtreeNodeIds(workingMemory, rootNodeId)) {
    const node = workingMemory.nodes.get(nodeId);
    if (node === undefined) continue;
    const picked = PREFERRED_TEXT_ATTRIBUTES.find((attr) => {
      const value = node.attributes[attr];
      return typeof value === "string" && value.trim().length > 0;
    });
    if (picked !== undefined) {
      parts.push((node.attributes[picked] as string).trim().replace(/\s+/g, " "));
      continue;
    }
    const fallback = Object.entries(node.attributes).find(
      ([k, v]) => !STRUCTURAL_ATTRIBUTES.has(k) && k !== "resource_ref" && typeof v === "string" && v.trim().length > 0
    );
    if (fallback !== undefined) parts.push((fallback[1] as string).trim().replace(/\s+/g, " "));
  }
  return parts.length > 0 ? parts.join(" ") : undefined;
}

function collectGroundedValues(
  target: Record<string, JsonValue>,
  nodeId: string,
  workingMemory: WorkingMemoryState,
  inferenceState: InferenceState | undefined
): void {
  const setIfAbsent = (key: string, value: JsonValue | undefined): void => {
    const norm = normalizeFieldKey(key);
    if (norm.length > 0 && value !== undefined && !Object.hasOwn(target, norm)) target[norm] = value;
  };
  for (const obs of workingMemory.observationsByNodeId.get(nodeId) ?? []) {
    if (obs.truth !== "true") continue;
    if (obs.predicate === "parsed_metric" || obs.predicate === "parsed_count") {
      const val = termNumber(obs.args[1]);
      const unit = termString(obs.args[2]);
      if (val !== undefined && unit !== undefined) setIfAbsent(unit, val);
    } else if (Object.hasOwn(SCALAR_OBS_FIELD, obs.predicate) && obs.args[1]?.kind === "literal") {
      setIfAbsent(SCALAR_OBS_FIELD[obs.predicate]!, obs.args[1].value);
    }
  }
  if (inferenceState === undefined) return;
  for (const fact of inferenceState.derivedFactsByPredicate.get("record_metric") ?? []) {
    if (fact.truth !== "true" || termString(fact.args[0]) !== nodeId) continue;
    const val = termNumber(fact.args[1]);
    const unit = termString(fact.args[2]);
    if (val !== undefined && unit !== undefined) setIfAbsent(unit, val);
  }
  for (const [predicate, field] of Object.entries(DERIVED_SCALAR_FIELD)) {
    for (const fact of inferenceState.derivedFactsByPredicate.get(predicate) ?? []) {
      if (fact.truth === "true" && termString(fact.args[0]) === nodeId && fact.args[1]?.kind === "literal") {
        setIfAbsent(field, fact.args[1].value);
      }
    }
  }
}

function scoreSourceHint(textParts: readonly string[], sourceHint: string | undefined): number {
  if (sourceHint === undefined || sourceHint.trim().length === 0) return 0;
  const hintTokens = new Set(analyzeText(sourceHint).lemmas);
  if (hintTokens.size === 0) return 0;
  let score = 0;
  for (const part of textParts) {
    for (const lemma of analyzeText(part).lemmas) if (hintTokens.has(lemma)) score += 1;
  }
  return score;
}

function extractGridRecords(
  workingMemory: WorkingMemoryState,
  inferenceState: InferenceState | undefined,
  options: ExtractFromWorkingMemoryOptions
): { readonly records: readonly JsonObject[]; readonly rowIds: ReadonlySet<string>; readonly gridIds: ReadonlySet<string> } {
  const cellObs = workingMemory.observationsByPredicate.get("grid_cell") ?? [];
  if (cellObs.length === 0) return { records: [], rowIds: new Set<string>(), gridIds: new Set<string>() };

  const headerNodeIds = new Set<string>();
  const headersByGrid = new Map<string, string[]>();
  for (const obs of workingMemory.observationsByPredicate.get("grid_header_cell") ?? []) {
    const gridId = termString(obs.args[0]);
    const headerId = termString(obs.args[2]);
    if (gridId === undefined || headerId === undefined) continue;
    headerNodeIds.add(headerId);
    const text = extractNodeSubtreeText(workingMemory, headerId);
    if (typeof text === "string") pushToMapList(headersByGrid, gridId, text);
  }

  const cellHeadersByCellId = new Map<string, string[]>();
  for (const obs of workingMemory.observationsByPredicate.get("cell_header") ?? []) {
    const cellId = termString(obs.args[0]);
    const headerText = termString(obs.args[1]);
    if (cellId === undefined || headerText === undefined || headerText.trim().length === 0) continue;
    if (!(cellHeadersByCellId.get(cellId) ?? []).includes(headerText)) pushToMapList(cellHeadersByCellId, cellId, headerText);
  }

  const rowOrderIndex = new Map<string, number>();
  for (const obs of workingMemory.observationsByPredicate.get("grid_row_index") ?? []) {
    const nodeId = termString(obs.args[0]);
    const idx = termNumber(obs.args[1]);
    if (nodeId !== undefined && idx !== undefined && !rowOrderIndex.has(nodeId)) rowOrderIndex.set(nodeId, idx);
  }

  const cellsByRow = new Map<string, Array<{ readonly colIdx: number; readonly cellId: string }>>();
  const seenRowCell = new Set<string>();
  for (const obs of cellObs) {
    const rowId = termString(obs.args[0]);
    const colIdx = termNumber(obs.args[1]);
    const cellId = termString(obs.args[2]);
    if (rowId === undefined || colIdx === undefined || cellId === undefined || headerNodeIds.has(cellId)) continue;
    const key = `${rowId}\u0000${cellId}`;
    if (seenRowCell.has(key)) continue;
    seenRowCell.add(key);
    pushToMapList(cellsByRow, rowId, { colIdx, cellId });
  }

  const multiRowGroupMembers = new Set<string>();
  const widthByGroup = new Map<string, number>();
  for (const obs of workingMemory.observationsByPredicate.get("repeating_group") ?? []) {
    const groupId = termString(obs.args[1]);
    const width = termNumber(obs.args[2]) ?? 1;
    if (groupId !== undefined && width >= 2) widthByGroup.set(groupId, width);
  }
  if (widthByGroup.size > 0) {
    for (const obs of workingMemory.observationsByPredicate.get("record_member") ?? []) {
      const groupId = termString(obs.args[0]);
      const memberId = termString(obs.args[1]);
      if (groupId !== undefined && memberId !== undefined && widthByGroup.has(groupId)) {
        multiRowGroupMembers.add(memberId);
      }
    }
  }

  const rowsByGrid = new Map<string, string[]>();
  const allGridRowIds = new Set<string>();
  const allGridIds = new Set<string>(headersByGrid.keys());
  for (const rowId of cellsByRow.keys()) {
    let gridId: string | undefined = rowId;
    while (gridId !== undefined && !headersByGrid.has(gridId)) gridId = workingMemory.nodes.get(gridId)?.parentId;
    const ownerGrid = gridId ?? workingMemory.nodes.get(rowId)?.parentId ?? "view_root";
    const rowHasHeader = (cellsByRow.get(rowId) ?? []).some((c) => (cellHeadersByCellId.get(c.cellId)?.length ?? 0) > 0);
    if (!headersByGrid.has(ownerGrid) && !rowHasHeader && multiRowGroupMembers.has(rowId)) continue;
    allGridRowIds.add(rowId);
    if (ownerGrid !== "view_root") allGridIds.add(ownerGrid);
    pushToMapList(rowsByGrid, ownerGrid, rowId);
  }

  let gridEntries = [...rowsByGrid.entries()].map(([gridId, rowIds]) => {
    const labelParts = [...(headersByGrid.get(gridId) ?? [])];
    const gridNode = workingMemory.nodes.get(gridId);
    if (gridNode !== undefined) {
      for (const attr of PREFERRED_TEXT_ATTRIBUTES) {
        if (typeof gridNode.attributes[attr] === "string") labelParts.push(gridNode.attributes[attr] as string);
      }
    }
    return { gridId, rowIds, hintScore: scoreSourceHint(labelParts, options.sourceHint) };
  });
  if (options.sourceHint !== undefined && gridEntries.length > 1) {
    const bestScore = Math.max(...gridEntries.map((entry) => entry.hintScore));
    if (bestScore > 0) gridEntries = gridEntries.filter((entry) => entry.hintScore === bestScore);
  }

  const docOrder = new Map<string, number>();
  let orderCursor = 0;
  for (const nodeId of workingMemory.nodes.keys()) docOrder.set(nodeId, orderCursor++);

  const records: JsonObject[] = [];
  for (const grid of gridEntries) {
    const orderedRows = [...grid.rowIds].sort((a, b) => {
      const diff = (rowOrderIndex.get(a) ?? Number.MAX_SAFE_INTEGER) - (rowOrderIndex.get(b) ?? Number.MAX_SAFE_INTEGER);
      return diff !== 0 ? diff : (docOrder.get(a) ?? 0) - (docOrder.get(b) ?? 0);
    });
    for (const rowId of orderedRows) {
      const record: Record<string, JsonValue> = {};
      for (const { colIdx, cellId } of [...(cellsByRow.get(rowId) ?? [])].sort((a, b) => a.colIdx - b.colIdx)) {
        const value = extractNodeSubtreeText(workingMemory, cellId);
        if (value !== undefined) {
          for (const header of cellHeadersByCellId.get(cellId) ?? [`col_${String(colIdx)}`]) {
            const norm = normalizeFieldKey(header);
            if (norm.length > 0 && !Object.hasOwn(record, norm)) record[norm] = value;
            if (!Object.hasOwn(record, header)) record[header] = value;
          }
        }
        for (const descId of collectSubtreeNodeIds(workingMemory, cellId)) {
          const refAttr = workingMemory.nodes.get(descId)?.attributes.resource_ref;
          if (isPresentValue(refAttr) && !Object.hasOwn(record, "resource_ref")) record.resource_ref = refAttr as JsonValue;
          collectGroundedValues(record, descId, workingMemory, inferenceState);
        }
      }
      if (Object.keys(record).length > 0) records.push(record);
    }
  }
  return { records, rowIds: allGridRowIds, gridIds: allGridIds };
}

function extractRepeatingGroupRecords(
  workingMemory: WorkingMemoryState,
  inferenceState: InferenceState | undefined,
  excludedRowIds: ReadonlySet<string>,
  excludedGridIds: ReadonlySet<string>,
  options: ExtractFromWorkingMemoryOptions
): readonly JsonObject[] {
  const groupObs = workingMemory.observationsByPredicate.get("repeating_group") ?? [];
  if (groupObs.length === 0) return [];

  const membersByGroup = new Map<string, Array<{ readonly memberId: string; readonly offset: number }>>();
  for (const obs of workingMemory.observationsByPredicate.get("record_member") ?? []) {
    const groupId = termString(obs.args[0]);
    const memberId = termString(obs.args[1]);
    if (groupId !== undefined && memberId !== undefined) {
      pushToMapList(membersByGroup, groupId, { memberId, offset: termNumber(obs.args[2]) ?? 0 });
    }
  }

  const ownersByNode = new Map<string, Set<string>>();
  const nodesByGroup = new Map<string, string[]>();
  for (const obs of workingMemory.observationsByPredicate.get("record_owner") ?? []) {
    const nodeId = termString(obs.args[0]);
    const groupId = termString(obs.args[1]);
    if (nodeId === undefined || groupId === undefined) continue;
    const ownerSet = ownersByNode.get(nodeId) ?? new Set<string>();
    ownerSet.add(groupId);
    ownersByNode.set(nodeId, ownerSet);
    if (!(nodesByGroup.get(groupId) ?? []).includes(nodeId)) pushToMapList(nodesByGroup, groupId, nodeId);
  }

  let selectedGroups = groupObs.flatMap((obs) => {
    const parentId = termString(obs.args[0]);
    const groupId = termString(obs.args[1]);
    if (parentId === undefined || groupId === undefined) return [];
    const parentOwners = ownersByNode.get(parentId);
    if (parentOwners !== undefined && [...parentOwners].some((owner) => owner !== groupId)) return [];
    if (
      (membersByGroup.get(groupId) ?? []).some(
        (member) => excludedRowIds.has(member.memberId) || excludedGridIds.has(member.memberId)
      )
    ) return [];
    return [{ parentId, groupId }];
  });

  if (options.sourceHint !== undefined && new Set(selectedGroups.map((e) => e.parentId)).size > 1) {
    const scoreByParent = new Map<string, number>();
    for (const parentId of new Set(selectedGroups.map((e) => e.parentId))) {
      const parts: string[] = [];
      for (const v of Object.values(workingMemory.nodes.get(parentId)?.attributes ?? {})) {
        if (typeof v === "string") parts.push(v);
      }
      for (const group of selectedGroups.filter((e) => e.parentId === parentId)) {
        for (const nodeId of nodesByGroup.get(group.groupId) ?? []) {
          for (const [k, v] of Object.entries(workingMemory.nodes.get(nodeId)?.attributes ?? {})) {
            parts.push(k);
            if (typeof v === "string") parts.push(v);
          }
        }
      }
      scoreByParent.set(parentId, scoreSourceHint(parts, options.sourceHint));
    }
    const best = Math.max(...scoreByParent.values());
    if (best > 0) selectedGroups = selectedGroups.filter((e) => (scoreByParent.get(e.parentId) ?? 0) === best);
  }

  const records: JsonObject[] = [];
  for (const { groupId } of selectedGroups) {
    const members = [...(membersByGroup.get(groupId) ?? [])].sort((a, b) => a.offset - b.offset);
    const ownedNodeIds = new Set<string>(nodesByGroup.get(groupId) ?? []);
    for (const member of members) {
      for (const descId of collectSubtreeNodeIds(workingMemory, member.memberId)) ownedNodeIds.add(descId);
    }
    const record: Record<string, JsonValue> = {};
    const setIfAbsent = (key: string, value: JsonValue | undefined): void => {
      const norm = normalizeFieldKey(key);
      if (norm.length > 0 && isPresentValue(value) && !Object.hasOwn(record, norm)) record[norm] = value as JsonValue;
    };
    for (const nodeId of ownedNodeIds) collectGroundedValues(record, nodeId, workingMemory, inferenceState);
    for (const nodeId of ownedNodeIds) {
      const node = workingMemory.nodes.get(nodeId);
      if (node === undefined) continue;
      const role = typeof node.attributes.role === "string" ? node.attributes.role.toLowerCase() : "";
      for (const [attr, value] of Object.entries(node.attributes)) {
        if (STRUCTURAL_ATTRIBUTES.has(attr) || !isPresentValue(value)) continue;
        setIfAbsent(TITLE_ROLES.has(role) && (attr === "text" || attr === "label") ? "title" : attr, value);
      }
    }
    const anchorNode = members[0] !== undefined ? workingMemory.nodes.get(members[0].memberId) : undefined;
    if (anchorNode !== undefined && !Object.hasOwn(record, "title")) {
      const titleAttr = PREFERRED_TEXT_ATTRIBUTES.find((attr) => isPresentValue(anchorNode.attributes[attr]));
      if (titleAttr !== undefined) setIfAbsent("title", anchorNode.attributes[titleAttr]);
    }
    if (Object.keys(record).length > 0) records.push(record);
  }
  return records;
}

/** Synthesizes structured records directly from working memory grids and repeating groups with grounded values. */
export function extractRecordsFromWorkingMemory(
  workingMemory: WorkingMemoryState,
  inferenceState?: InferenceState,
  options: ExtractFromWorkingMemoryOptions = {}
): readonly JsonObject[] {
  const gridResult = extractGridRecords(workingMemory, inferenceState, options);
  return [
    ...gridResult.records,
    ...extractRepeatingGroupRecords(workingMemory, inferenceState, gridResult.rowIds, gridResult.gridIds, options)
  ];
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
    let hasValue = false;
    const entries = fields.map((field) => {
      const resolved = resolveRecordFieldValue(currentRecord, field, aliasIndex);
      if (resolved.found && resolved.value !== undefined) {
        hasValue = true;
        return [normalizeFieldKey(field), normalizeDedupeValue(resolved.value)] as const;
      }
      return [normalizeFieldKey(field), null] as const;
    });
    return hasValue ? JSON.stringify(entries) : undefined;
  };
  let currentRecord: JsonObject = {};
  const seen = new Set<string>();
  const out: JsonObject[] = [];
  let removed = 0;
  const dedupeBy = goal.extraction?.dedupeBy;
  const sortedGoalFields = [...goal.fields].sort(compareCodeUnits);
  for (const record of records) {
    currentRecord = record;
    const key =
      (Array.isArray(dedupeBy) && dedupeBy.length > 0 ? serialize(dedupeBy) : undefined) ??
      (dedupeBy !== "all" ? serialize(sortedGoalFields) : undefined) ??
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
  const fieldCoverage: FieldCoverageReport[] = [];
  const missingRequiredFields: string[] = [];
  for (const field of goal.fields) {
    const optional = getEquivalentFieldKeys(field, aliasIndex).some((key) => optionalSet.has(key));
    let presentCount = 0;
    for (const record of records) if (resolveRecordFieldValue(record, field, aliasIndex).found) presentCount += 1;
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
  const projected: Record<string, JsonValue> = {};
  for (const field of fields) {
    const resolved = resolveRecordFieldValue(record, field, aliasIndex);
    projected[field] = resolved.found && resolved.value !== undefined ? resolved.value : null;
  }
  return projected;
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
  const payloadSummary = collectPayloadRecords(input.payloads ?? []);
  let workingRecords: readonly JsonObject[] = payloadSummary.records;
  let usedWorkingMemoryFallback = false;
  if (workingMemory !== undefined) {
    const wmOptions: ExtractFromWorkingMemoryOptions = { sourceHint: goal.extraction?.sourceHint, aliasIndex, requestedFields: goal.fields };
    if (workingRecords.length === 0) {
      const synthesized = extractRecordsFromWorkingMemory(workingMemory, inferenceState, wmOptions);
      if (synthesized.length > 0) {
        workingRecords = synthesized;
        usedWorkingMemoryFallback = true;
      }
    } else if (workingRecords.some((r) => goal.fields.some((f) => !resolveRecordFieldValue(r, f, aliasIndex).found))) {
      const enriched = enrichPartialRecords(workingRecords, extractRecordsFromWorkingMemory(workingMemory, inferenceState, wmOptions), goal.fields, aliasIndex);
      if (enriched.changed) {
        workingRecords = enriched.records;
        usedWorkingMemoryFallback = true;
      }
    }
  }

  const deduped = deduplicateRecords(workingRecords, goal, aliasIndex);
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
  const rowLimit = goal.extraction?.rowLimit ?? goal.select?.limit;
  const slicedRecords = rowLimit !== undefined ? sortedRecords.slice(0, rowLimit) : sortedRecords;
  return {
    columns: [...goal.fields],
    rows: slicedRecords.map((record) => projectRecord(record, goal.fields, aliasIndex)),
    filteredRows: sortedRecords.map((record) => projectRecord(record, goal.fields, aliasIndex)),
    rawRecordCount: workingRecords.length, dedupedRecordCount: deduped.records.length, dedupedRemoved: deduped.removed,
    batchesObserved: payloadSummary.batchesObserved, fieldCoverage: coverage.fieldCoverage,
    missingRequiredFields: coverage.missingRequiredFields, hasPendingCoverageMore: payloadSummary.hasPendingCoverageMore,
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
