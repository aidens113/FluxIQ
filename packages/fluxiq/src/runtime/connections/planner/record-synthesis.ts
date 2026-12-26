import type { FactTerm } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { analyzeText } from "../grounding/index.ts";
import type { InferenceState } from "../inference/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import { normalizeFieldKey, type FieldAliasIndex } from "./constraints.ts";
import {
  collectSubtreeNodeIds,
  selectWorkingMemoryWithViewSummary
} from "./view-summary-record.ts";

/** Options for synthesizing structured records directly from working memory. */
export type ExtractFromWorkingMemoryOptions = {
  readonly sourceHint?: string | undefined;
  readonly aliasIndex?: FieldAliasIndex | undefined;
  readonly requestedFields?: readonly string[] | undefined;
  readonly allowViewSummaryFallback?: boolean | undefined;
};

const STRUCTURAL_ATTRIBUTES = new Set<string>([
  "role", "kind", "type", "nodeType", "node_type", "rowIndex", "row_index", "rowindex", "colIndex", "col_index", "colindex",
  "rowspan", "rowSpan", "row_span", "colspan", "colSpan", "col_span", "header", "headerText", "header_text", "columnHeader", "column_header"
]);
const PREFERRED_TEXT_ATTRIBUTES = ["text", "label", "title", "name", "value", "content", "display", "caption", "description", "summary"] as const;
const TITLE_ROLES = new Set<string>(["title", "heading", "item_title", "record_title", "header"]);
const SCALAR_OBS_FIELD: Readonly<Record<string, string>> = {
  parsed_currency: "price", parsed_rating: "rating", parsed_percent: "percent", parsed_date: "date",
  parsed_datetime: "datetime", parsed_duration: "duration", parsed_relative_time: "relative_time", parsed_abbreviated_number: "metric_value"
};
const DERIVED_SCALAR_FIELD: Readonly<Record<string, string>> = {
  container_price: "price", container_rating: "rating", record_date: "date",
  record_duration: "duration", record_relative_time: "relative_time", record_title: "title", item_label: "title"
};
const DERIVED_SCALAR_FIELD_ENTRIES = Object.entries(DERIVED_SCALAR_FIELD);

type IndexedDerivedField = { readonly key: string; readonly value: JsonValue };
type DerivedFieldsByNode = ReadonlyMap<string, readonly IndexedDerivedField[]>;

const NO_INFERENCE_CACHE_KEY = {} as InferenceState;
const workingMemoryRecordCache = new WeakMap<
  WorkingMemoryState,
  WeakMap<InferenceState, Map<string, readonly JsonObject[]>>
>();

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

function buildDerivedFieldIndex(inferenceState: InferenceState | undefined): DerivedFieldsByNode | undefined {
  if (inferenceState === undefined) return undefined;
  const byNode = new Map<string, IndexedDerivedField[]>();
  for (const fact of inferenceState.derivedFactsByPredicate.get("record_metric") ?? []) {
    if (fact.truth !== "true") continue;
    const nodeId = termString(fact.args[0]);
    const val = termNumber(fact.args[1]);
    const unit = termString(fact.args[2]);
    if (nodeId !== undefined && val !== undefined && unit !== undefined) {
      pushToMapList(byNode, nodeId, { key: unit, value: val });
    }
  }
  for (const [predicate, field] of DERIVED_SCALAR_FIELD_ENTRIES) {
    for (const fact of inferenceState.derivedFactsByPredicate.get(predicate) ?? []) {
      if (fact.truth !== "true") continue;
      const nodeId = termString(fact.args[0]);
      if (nodeId !== undefined && fact.args[1]?.kind === "literal") {
        pushToMapList(byNode, nodeId, { key: field, value: fact.args[1].value });
      }
    }
  }
  return byNode.size > 0 ? byNode : undefined;
}

function collectGroundedValues(
  target: Record<string, JsonValue>,
  nodeId: string,
  workingMemory: WorkingMemoryState,
  derivedByNode: DerivedFieldsByNode | undefined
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
  const derivedEntries = derivedByNode?.get(nodeId);
  if (derivedEntries !== undefined) {
    for (const entry of derivedEntries) setIfAbsent(entry.key, entry.value);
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
  derivedByNode: DerivedFieldsByNode | undefined,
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
          collectGroundedValues(record, descId, workingMemory, derivedByNode);
        }
      }
      if (Object.keys(record).length > 0) records.push(record);
    }
  }
  return { records, rowIds: allGridRowIds, gridIds: allGridIds };
}

function extractRepeatingGroupRecords(
  workingMemory: WorkingMemoryState,
  derivedByNode: DerivedFieldsByNode | undefined,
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
  const nodesByGroup = new Map<string, Set<string>>();
  for (const obs of workingMemory.observationsByPredicate.get("record_owner") ?? []) {
    const nodeId = termString(obs.args[0]);
    const groupId = termString(obs.args[1]);
    if (nodeId === undefined || groupId === undefined) continue;
    let ownerSet = ownersByNode.get(nodeId);
    if (ownerSet === undefined) {
      ownerSet = new Set<string>();
      ownersByNode.set(nodeId, ownerSet);
    }
    ownerSet.add(groupId);
    let groupNodes = nodesByGroup.get(groupId);
    if (groupNodes === undefined) {
      groupNodes = new Set<string>();
      nodesByGroup.set(groupId, groupNodes);
    }
    groupNodes.add(nodeId);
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

  if (options.sourceHint !== undefined) {
    const groupsByParent = new Map<string, Array<{ readonly parentId: string; readonly groupId: string }>>();
    for (const group of selectedGroups) pushToMapList(groupsByParent, group.parentId, group);
    if (groupsByParent.size > 1) {
      const scoreByParent = new Map<string, number>();
      for (const [parentId, parentGroups] of groupsByParent) {
        const parts: string[] = [];
        for (const v of Object.values(workingMemory.nodes.get(parentId)?.attributes ?? {})) {
          if (typeof v === "string") parts.push(v);
        }
        for (const group of parentGroups) {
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
    for (const nodeId of ownedNodeIds) collectGroundedValues(record, nodeId, workingMemory, derivedByNode);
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

function getOrCreateCacheBucket(
  workingMemory: WorkingMemoryState,
  inferenceState: InferenceState | undefined
): Map<string, readonly JsonObject[]> {
  let byInference = workingMemoryRecordCache.get(workingMemory);
  if (byInference === undefined) {
    byInference = new WeakMap<InferenceState, Map<string, readonly JsonObject[]>>();
    workingMemoryRecordCache.set(workingMemory, byInference);
  }
  const infKey = inferenceState ?? NO_INFERENCE_CACHE_KEY;
  let bucket = byInference.get(infKey);
  if (bucket === undefined) {
    bucket = new Map<string, readonly JsonObject[]>();
    byInference.set(infKey, bucket);
  }
  return bucket;
}

/**
 * Synthesizes structured records directly from working memory grids and repeating groups
 * with grounded values. Results are memoized per `(workingMemory, inferenceState, sourceHint,
 * allowViewSummaryFallback, requestedFields)` via `WeakMap` so large views are never rescanned.
 */
export function extractRecordsFromWorkingMemory(
  workingMemory: WorkingMemoryState,
  inferenceState?: InferenceState,
  options: ExtractFromWorkingMemoryOptions = {}
): readonly JsonObject[] {
  const bucket = getOrCreateCacheBucket(workingMemory, inferenceState);
  const sourceHintKey = options.sourceHint ?? "";
  const allowSummary = options.allowViewSummaryFallback === true;
  const requestedFieldsKey =
    allowSummary && options.requestedFields !== undefined ? options.requestedFields.join("\u0001") : "";
  const fullKey = `${allowSummary ? "1" : "0"}\u0000${sourceHintKey}\u0000${requestedFieldsKey}`;
  const cached = bucket.get(fullKey);
  if (cached !== undefined) return cached;

  const baseKey = `0\u0000${sourceHintKey}\u0000`;
  let baseRecords = bucket.get(baseKey);
  if (baseRecords === undefined) {
    const derivedByNode = buildDerivedFieldIndex(inferenceState);
    const gridResult = extractGridRecords(workingMemory, derivedByNode, options);
    baseRecords = [
      ...gridResult.records,
      ...extractRepeatingGroupRecords(workingMemory, derivedByNode, gridResult.rowIds, gridResult.gridIds, options)
    ];
    bucket.set(baseKey, baseRecords);
  }

  if (!allowSummary) return baseRecords;

  const withSummary = selectWorkingMemoryWithViewSummary(
    baseRecords,
    workingMemory,
    options.requestedFields,
    options.aliasIndex
  );
  bucket.set(fullKey, withSummary);
  return withSummary;
}
