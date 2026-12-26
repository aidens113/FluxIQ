import type {
  ConditionClause,
  ContrastiveRunnerUp,
  ExtractDataGoalSpec,
  FactAtom,
  ForEachGoalSpec,
  GoalSpec
} from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import {
  evaluateConditionClauses,
  sortBindings,
  type Bindings,
  type UnificationContext
} from "../inference/index.ts";
import { compareCodeUnits, type CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "../working-memory/index.ts";
import {
  isActionCycle,
  resolveActionSpec,
  resolveEffectiveSafety
} from "./action-spec.ts";
import {
  buildSuppressedCandidateKey,
  compareScoredCandidates,
  type ForEachSourceItem,
  type ScoredCandidate
} from "./candidate-eval.ts";
import { getEquivalentFieldKeys, type FieldAliasIndex } from "./constraints.ts";
import { resolveRecordFieldValue } from "./extraction-field-match.ts";
import { scoreCandidateRule } from "./scoring.ts";
import { sortRecordsLocally } from "./sort-fallback.ts";
import type { ActionHistoryEntry } from "./types.ts";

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

function recordMatchesAnyField(
  record: JsonObject,
  fields: readonly string[],
  aliasIndex: FieldAliasIndex | undefined
): boolean {
  if (recordHasAnyField(record, fields, aliasIndex)) return true;
  return fields.some((field) => resolveRecordFieldValue(record, field, aliasIndex).found);
}

function findForEachSplitIndex(params: {
  readonly dataReturned: readonly JsonValue[];
  readonly sourceFields: readonly string[];
  readonly itemOnlyFields: readonly string[];
  readonly aliasIndex: FieldAliasIndex | undefined;
  readonly sourceDataEndIndex: number | undefined;
}): number | undefined {
  const { dataReturned, sourceFields, itemOnlyFields, aliasIndex, sourceDataEndIndex } = params;
  if (
    sourceDataEndIndex !== undefined &&
    sourceDataEndIndex > 0 &&
    sourceDataEndIndex < dataReturned.length
  ) {
    return sourceDataEndIndex;
  }

  // Pass 1: strict disjoint partition (leading batch(es) match sourceFields & lack all itemOnlyFields).
  let strictSplit = 0;
  let strictValid = true;
  for (let idx = 0; idx < dataReturned.length; idx += 1) {
    const rows = extractRowsFromPayload(dataReturned[idx]!);
    if (rows.length === 0) {
      strictValid = false;
      break;
    }
    const hasItemOnly = rows.some((row) => recordHasAnyField(row, itemOnlyFields, aliasIndex));
    if (hasItemOnly) break;
    if (!rows.some((row) => recordMatchesAnyField(row, sourceFields, aliasIndex))) {
      strictValid = false;
      break;
    }
    strictSplit = idx + 1;
  }
  if (strictValid && strictSplit > 0 && strictSplit < dataReturned.length) {
    return strictSplit;
  }

  // Pass 2: overlapping-column partition (source rows already carry some itemOnlyFields such as
  // price/url, while trailing per-item detail payloads introduce additional detail-only fields).
  const leadRows = extractRowsFromPayload(dataReturned[0]!);
  if (leadRows.length === 0 || !leadRows.some((row) => recordMatchesAnyField(row, sourceFields, aliasIndex))) {
    return undefined;
  }
  const detailOnlyFields = itemOnlyFields.filter(
    (field) => !leadRows.some((row) => recordMatchesAnyField(row, [field], aliasIndex))
  );
  if (detailOnlyFields.length === 0) return undefined;

  let overlapSplit = 0;
  for (let idx = 0; idx < dataReturned.length; idx += 1) {
    const rows = extractRowsFromPayload(dataReturned[idx]!);
    if (rows.length === 0) return undefined;
    if (rows.some((row) => recordMatchesAnyField(row, detailOnlyFields, aliasIndex))) break;
    if (!rows.some((row) => recordMatchesAnyField(row, sourceFields, aliasIndex))) return undefined;
    overlapSplit = idx + 1;
  }
  return overlapSplit > 0 && overlapSplit < dataReturned.length ? overlapSplit : undefined;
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
 * `itemGoal` carry distinct column sets (including overlapping columns and raw source keys),
 * emitting combined multi-column rows without phantom nulls.
 * Returns `undefined` when payloads do not cleanly split into source + detail records.
 */
export function tryShapeForEachOutputs(params: {
  readonly goal: ForEachGoalSpec;
  readonly dataReturned: readonly JsonValue[];
  readonly aliasIndex?: FieldAliasIndex | undefined;
  readonly sourceDataEndIndex?: number | undefined;
}): JsonValue | undefined {
  const { goal, dataReturned, aliasIndex, sourceDataEndIndex } = params;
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

  const splitIndex = findForEachSplitIndex({
    dataReturned,
    sourceFields,
    itemOnlyFields,
    aliasIndex,
    sourceDataEndIndex
  });
  if (splitIndex === undefined) return undefined;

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
      const existing = combined[key];
      const existingEmpty =
        !Object.hasOwn(combined, key) ||
        existing === null ||
        existing === undefined ||
        (typeof existing === "string" && existing.trim().length === 0);
      if (existingEmpty) combined[key] = value;
    }
    const projected: Record<string, JsonValue> = {};
    for (const col of mergedColumns) {
      let resolved: JsonValue | undefined;
      for (const equiv of getEquivalentFieldKeys(col, aliasIndex)) {
        const directKey = Object.keys(combined).find((k) =>
          getEquivalentFieldKeys(k, aliasIndex).includes(equiv)
        );
        if (directKey !== undefined && combined[directKey] !== undefined && combined[directKey] !== null) {
          resolved = combined[directKey];
          break;
        }
      }
      if (resolved === undefined) {
        const fallback = resolveRecordFieldValue(combined, col, aliasIndex);
        if (fallback.found && fallback.value !== undefined) resolved = fallback.value;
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

const PASSIVE_DATA_ACTIONS: ReadonlySet<string> = new Set(["read", "hover", "focus", "inspect"]);

/**
 * Returns true when the active view exposes an enabled, unread non-passive data-returning
 * collection action (excluding `offeredOn: "shown"` passive inspection actions such as `read`).
 */
export function hasNonPassiveUnreadCollection(
  workingMemory: WorkingMemoryState,
  environment: Environment | undefined,
  readCollectionKeys: ReadonlySet<string> | undefined
): boolean {
  if (environment === undefined) return false;
  for (const node of workingMemory.nodes.values()) {
    if (node.attributes.disabled === true || node.attributes.hidden === true) continue;
    const hasCollection = node.actions.some((act) => {
      if (PASSIVE_DATA_ACTIONS.has(act)) return false;
      const decl = Object.hasOwn(environment.actions, act) ? environment.actions[act] : undefined;
      return decl?.returns === "data" && decl.offeredOn !== "shown";
    });
    if (!hasCollection) continue;
    const key = `${workingMemory.stateSignature}::${node.nodeId}`;
    if (readCollectionKeys?.has(key) !== true) return true;
  }
  return false;
}

/**
 * Returns true when the active view exposes any enabled non-passive data-returning
 * collection action (even if already read on this view).
 */
export function hasNonPassiveDataAction(
  workingMemory: WorkingMemoryState,
  environment: Environment | undefined
): boolean {
  if (environment === undefined) return false;
  for (const node of workingMemory.nodes.values()) {
    if (node.attributes.disabled === true || node.attributes.hidden === true) continue;
    if (
      node.actions.some((act) => {
        if (PASSIVE_DATA_ACTIONS.has(act)) return false;
        const decl = Object.hasOwn(environment.actions, act) ? environment.actions[act] : undefined;
        return decl?.returns === "data" && decl.offeredOn !== "shown";
      })
    ) {
      return true;
    }
  }
  return false;
}

const NODE_ADDRESS_ATTRS = ["address", "url", "href", "targetUrl", "link"] as const;
const ADDRESS_ATTR_SET: ReadonlySet<string> = new Set(NODE_ADDRESS_ATTRS);
const BLOCKED_OPEN_ITEM_CONCEPTS: ReadonlySet<string> = new Set([
  "next_batch", "next_page", "previous_batch", "add_to_cart", "add_to_basket",
  "proceed_checkout", "confirm_order", "commit_order", "submit_form", "triage_flag",
  "remove_item", "delete_item", "publish", "purchase", "save_changes", "transfer_funds",
  "approve", "upload", "create_account", "sign_up", "login", "logout", "subscribe", "unsubscribe"
]);
const BLOCKED_OPEN_RULE_OR_ACTION_RE =
  /(?:^|[\s._-])(?:add[-_]?to[-_]?(?:cart|basket)|order[-_]?from|proceed[-_]?(?:to[-_]?)?checkout|submit[-_]?(?:form|order|post|review|comment|entry|application)|confirm[-_]?order|commit[-_]?order|place[-_]?order|remove[-_]?item|delete|purge|publish|purchase|buy[-_]?now|checkout|transfer[-_]?funds|save[-_]?changes|create[-_]?account|sign[-_]?up|log[-_]?in|sign[-_]?in|register|subscribe|unsubscribe|upload|next[-_]?(?:page|batch)|previous[-_]?(?:page|batch)|go[-_]?back)(?:$|[\s._-])/i;
const OPEN_TARGET_BINDING_KEYS: ReadonlySet<string> = new Set([
  "targetQuery", "targetAddress", "targetRef"
]);

/** Unique visible, non-blocked, view-navigating node resolved by `for_each` source item address. */
export type OpenItemAddressMatch = {
  readonly nodeId: string;
  readonly ref?: string | undefined;
  readonly matchKind: "exact" | "fragment_stripped" | "path_only";
};

function hasBlockedRoleOrConcept(workingMemory: WorkingMemoryState, node: WorkingMemoryNodeSnapshot): boolean {
  for (const attr of ["role", "kind"] as const) {
    const raw = node.attributes[attr];
    if (typeof raw === "string") {
      const lower = raw.toLowerCase();
      if (lower.includes("credential") || lower.includes("secret")) return true;
    }
  }
  for (const obs of workingMemory.observationsByNodeId.get(node.nodeId) ?? []) {
    if (obs.predicate !== "phrase_concept" || obs.truth !== "true") continue;
    const concept = obs.args[1]?.kind === "literal" ? obs.args[1].value : undefined;
    const polarity = obs.args[2]?.kind === "literal" ? obs.args[2].value : undefined;
    if (typeof concept === "string" && BLOCKED_OPEN_ITEM_CONCEPTS.has(concept) && polarity !== "negative") {
      return true;
    }
  }
  return false;
}

function nodeOffersSafeViewNavigation(
  node: WorkingMemoryNodeSnapshot,
  environment: Environment | undefined
): boolean {
  if (node.actions.length === 0) return false;
  if (environment === undefined) return true;
  return node.actions.some((act) => {
    const decl = Object.hasOwn(environment.actions, act) ? environment.actions[act] : undefined;
    return (
      decl !== undefined &&
      decl.returns === "view" &&
      decl.lasting === undefined &&
      decl.consequences === undefined &&
      decl.explorable !== false
    );
  });
}

function extractOriginPrefix(raw: string): string | undefined {
  const schemeSep = raw.indexOf("://");
  if (schemeSep <= 0) return undefined;
  const pathStart = raw.indexOf("/", schemeSep + 3);
  const queryStart = raw.indexOf("?", schemeSep + 3);
  const hashStart = raw.indexOf("#", schemeSep + 3);
  let end = raw.length;
  for (const idx of [pathStart, queryStart, hashStart]) {
    if (idx >= 0 && idx < end) end = idx;
  }
  return end > schemeSep + 3 ? raw.slice(0, end) : undefined;
}

function parseNormalizedAddress(
  raw: string,
  baseUrl: string | undefined
): { readonly noHash: string; readonly originPath: string; readonly pathLen: number } | undefined {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  const hashIdx = trimmed.indexOf("#");
  const strippedHash = hashIdx > 0 ? trimmed.slice(0, hashIdx) : trimmed;
  let absolute = strippedHash;
  const baseOrigin = baseUrl !== undefined ? extractOriginPrefix(baseUrl) : undefined;
  if (baseOrigin !== undefined && strippedHash.startsWith("/") && !strippedHash.startsWith("//")) {
    absolute = `${baseOrigin}${strippedHash}`;
  }
  const queryIdx = absolute.indexOf("?");
  const originPath = queryIdx > 0 ? absolute.slice(0, queryIdx) : absolute;
  const schemeSep = originPath.indexOf("://");
  const pathStart = schemeSep > 0 ? originPath.indexOf("/", schemeSep + 3) : -1;
  const pathPart = pathStart >= 0 ? originPath.slice(pathStart) : schemeSep > 0 ? "" : originPath;
  return { noHash: absolute, originPath, pathLen: pathPart.length };
}

/**
 * Finds a unique visible, enabled, non-blocked view-navigating node in working memory matching
 * a `for_each` source item's address (exact -> fragment-stripped -> unique path-only).
 * Returns `undefined` when missing or ambiguous.
 */
export function findOpenItemNodeByAddress(
  workingMemory: WorkingMemoryState,
  address: string | undefined,
  environment?: Environment | undefined
): OpenItemAddressMatch | undefined {
  const target = address?.trim();
  if (target === undefined || target.length === 0) return undefined;
  const baseUrl = workingMemory.context.url?.trim() || undefined;
  const parsedTarget = parseNormalizedAddress(target, baseUrl);
  const candidates: WorkingMemoryNodeSnapshot[] = [];
  for (const node of [...workingMemory.nodes.values()].sort((a, b) => compareCodeUnits(a.nodeId, b.nodeId))) {
    if (node.attributes.hidden === true || node.attributes.disabled === true) continue;
    if (hasBlockedRoleOrConcept(workingMemory, node)) continue;
    if (!nodeOffersSafeViewNavigation(node, environment)) continue;
    candidates.push(node);
  }
  const toMatch = (node: WorkingMemoryNodeSnapshot, matchKind: OpenItemAddressMatch["matchKind"]): OpenItemAddressMatch => {
    const ref = workingMemory.resolveRef(node.nodeId);
    return { nodeId: node.nodeId, ...(ref !== undefined ? { ref } : {}), matchKind };
  };
  const exact: WorkingMemoryNodeSnapshot[] = [];
  const noHash: WorkingMemoryNodeSnapshot[] = [];
  const pathOnly: WorkingMemoryNodeSnapshot[] = [];
  for (const node of candidates) {
    let matchedExact = false;
    let matchedNoHash = false;
    let matchedPath = false;
    for (const attr of NODE_ADDRESS_ATTRS) {
      const raw = node.attributes[attr];
      if (typeof raw !== "string") continue;
      const trimmed = raw.trim();
      if (trimmed.length === 0) continue;
      if (trimmed === target) {
        matchedExact = true;
        break;
      }
      if (parsedTarget !== undefined) {
        const parsedNode = parseNormalizedAddress(trimmed, baseUrl);
        if (parsedNode !== undefined) {
          if (parsedNode.noHash === parsedTarget.noHash) matchedNoHash = true;
          else if (
            parsedTarget.pathLen >= 2 &&
            parsedTarget.originPath !== "/" &&
            !parsedTarget.originPath.endsWith("://") &&
            parsedNode.originPath === parsedTarget.originPath
          ) {
            matchedPath = true;
          }
        }
      }
    }
    if (matchedExact) exact.push(node);
    else if (matchedNoHash) noHash.push(node);
    else if (matchedPath) pathOnly.push(node);
  }
  if (exact.length === 1) return toMatch(exact[0]!, "exact");
  if (exact.length > 1) return undefined;
  if (noHash.length === 1) return toMatch(noHash[0]!, "fragment_stripped");
  if (noHash.length > 1) return undefined;
  return pathOnly.length === 1 ? toMatch(pathOnly[0]!, "path_only") : undefined;
}

function collectInputBindingVarNames(clauses: readonly ConditionClause[], keySet: ReadonlySet<string>): ReadonlySet<string> {
  const vars = new Set<string>();
  for (const clause of clauses) {
    if (clause.atom.predicate !== "input_binding" || (clause.expectedTruth ?? "true") !== "true") continue;
    const keyArg = clause.atom.args[0];
    const valArg = clause.atom.args[1];
    if (keyArg?.kind === "literal" && typeof keyArg.value === "string" && keySet.has(keyArg.value) && valArg?.kind === "variable") {
      vars.add(valArg.name);
    }
  }
  return vars;
}

function isSkippableOpenItemClause(
  clause: ConditionClause,
  targetVar: string,
  queryVars: ReadonlySet<string>,
  addressVars: ReadonlySet<string>
): boolean {
  if ((clause.expectedTruth ?? "true") !== "true") return false;
  const { predicate, args } = clause.atom;
  if (predicate === "matches_query" && args.length >= 2) {
    const nArg = args[0];
    const qArg = args[1];
    return nArg?.kind === "variable" && nArg.name === targetVar && qArg?.kind === "variable" && queryVars.has(qArg.name);
  }
  if (predicate === "node_attr" && args.length >= 3) {
    const nArg = args[0];
    const attrArg = args[1];
    const valArg = args[2];
    return (
      nArg?.kind === "variable" &&
      nArg.name === targetVar &&
      attrArg?.kind === "literal" &&
      typeof attrArg.value === "string" &&
      ADDRESS_ATTR_SET.has(attrArg.value) &&
      valArg?.kind === "variable" &&
      addressVars.has(valArg.name)
    );
  }
  return false;
}

function ruleTargetsForEachOpen(clauses: readonly ConditionClause[]): boolean {
  for (const clause of clauses) {
    if ((clause.expectedTruth ?? "true") !== "true") continue;
    const { predicate, args } = clause.atom;
    if (predicate === "active_goal_kind" && args[0]?.kind === "literal" && args[0].value === "for_each") return true;
    if (predicate === "input_binding" && args[0]?.kind === "literal" && typeof args[0].value === "string" && OPEN_TARGET_BINDING_KEYS.has(args[0].value)) {
      return true;
    }
  }
  return false;
}

function buildGroundActionSpec(resolved: ReturnType<typeof resolveActionSpec> & { ok: true }) {
  const params: Record<string, { kind: "literal"; value: string | number | boolean | null }> = {};
  for (const [key, val] of Object.entries(resolved.resolved.params)) {
    if (typeof val === "string" || typeof val === "number" || typeof val === "boolean" || val === null) {
      params[key] = { kind: "literal", value: val };
    }
  }
  return {
    action: resolved.resolved.action,
    ...(resolved.resolved.targetNodeId !== undefined
      ? { target: { kind: "nodeId" as const, nodeId: resolved.resolved.targetNodeId } }
      : {}),
    ...(Object.keys(params).length > 0 ? { params } : {})
  };
}

/**
 * Fail-closed fallback for `for_each` `open_next_item` when normal KB rule matching yielded
 * zero candidates solely because an actionable link node lacks label/text (e.g. an untitled
 * item card link carrying only `href`) while uniquely matching `targetItem.address`.
 * Reuses a real enabled non-write `for_each` transition rule from `kb`, evaluating every
 * non-query/non-address precondition against the matched node.
 */
export function tryResolveOpenItemByAddressFallback(params: {
  readonly targetItem: ForEachSourceItem;
  readonly kb: CompiledKnowledgeBase;
  readonly evalContext: UnificationContext;
  readonly workingMemory: WorkingMemoryState;
  readonly environment: Environment | undefined;
  readonly inputBindings: Readonly<Record<string, JsonValue>>;
  readonly allowLasting: boolean;
  readonly blockLasting: boolean;
  readonly history: readonly ActionHistoryEntry[] | undefined;
  readonly goalId: string;
  readonly suppressedActionKeys: ReadonlySet<string> | undefined;
  readonly decidedAtMs: number;
  readonly runnerUps: ContrastiveRunnerUp[];
}): ScoredCandidate | undefined {
  const {
    targetItem, kb, evalContext, workingMemory, environment, inputBindings,
    allowLasting, blockLasting, history, goalId, suppressedActionKeys, decidedAtMs
  } = params;
  const match = findOpenItemNodeByAddress(workingMemory, targetItem.address, environment);
  if (match === undefined || targetItem.address === undefined) return undefined;

  const candidates: ScoredCandidate[] = [];
  for (const rule of kb.transitionRules) {
    if (rule.enabled === false) continue;
    if (rule.evidenceGrade === "needs_refinement" || rule.evidenceGrade === "refuted") continue;
    if (rule.safety === "lasting") continue;
    if (!ruleTargetsForEachOpen(rule.when)) continue;
    if (rule.do.target?.kind !== "variable") continue;
    if (BLOCKED_OPEN_RULE_OR_ACTION_RE.test(rule.id) || BLOCKED_OPEN_RULE_OR_ACTION_RE.test(rule.do.action)) {
      continue;
    }
    const actionDecl = environment !== undefined && Object.hasOwn(environment.actions, rule.do.action)
      ? environment.actions[rule.do.action]
      : undefined;
    if (
      environment !== undefined &&
      (actionDecl === undefined ||
        actionDecl.returns !== "view" ||
        actionDecl.lasting !== undefined ||
        actionDecl.consequences !== undefined ||
        actionDecl.explorable === false)
    ) {
      continue;
    }
    const effectiveSafety = resolveEffectiveSafety(rule.safety, rule.do.action, environment, kb);
    if (effectiveSafety === "lasting") continue;

    const targetVar = rule.do.target.name;
    const queryVars = collectInputBindingVarNames(rule.when, new Set(["targetQuery"]));
    const addressVars = collectInputBindingVarNames(rule.when, new Set(["targetAddress"]));
    const remaining: ConditionClause[] = [];
    let skippedCount = 0;
    for (const clause of rule.when) {
      if (isSkippableOpenItemClause(clause, targetVar, queryVars, addressVars)) skippedCount += 1;
      else remaining.push(clause);
    }
    if (skippedCount === 0) continue;

    const seedBindings: Bindings = { [targetVar]: { kind: "nodeId", nodeId: match.nodeId } };
    const evaluation = evaluateConditionClauses(remaining, evalContext, seedBindings);
    if (evaluation.truth !== "true" || evaluation.matches.length === 0) continue;
    const matched = evaluation.matches[0]!;
    const resolved = resolveActionSpec(
      rule.do,
      matched.bindings,
      inputBindings,
      workingMemory,
      effectiveSafety,
      allowLasting
    );
    if (!resolved.ok || resolved.resolved.targetNodeId !== match.nodeId) continue;
    const suppressionKey = buildSuppressedCandidateKey(workingMemory.stateSignature, rule.id, match.nodeId);
    if (suppressedActionKeys?.has(suppressionKey) === true || suppressedActionKeys?.has(resolved.resolved.actionKey) === true) {
      continue;
    }
    if (isActionCycle(history ?? [], workingMemory.stateSignature, goalId, resolved.resolved.actionKey)) continue;

    const scoreBreakdown = scoreCandidateRule(rule, {
      nowMs: decidedAtMs,
      linguisticMatchStrength: 1,
      tieBreakerId: rule.id
    });
    const addressAtom: FactAtom = {
      predicate: "target_address_match",
      args: [
        { kind: "nodeId", nodeId: match.nodeId },
        { kind: "literal", value: targetItem.address },
        { kind: "literal", value: match.matchKind }
      ]
    };
    candidates.push({
      ruleId: rule.id,
      ruleKind: "transition",
      layer: rule.layer,
      evidenceGrade: rule.evidenceGrade,
      bindings: sortBindings(matched.bindings),
      scoreBreakdown,
      action: resolved.resolved,
      actionSpec: buildGroundActionSpec(resolved),
      derivationStep: {
        id: `drv_${String(workingMemory.stepIndex)}_${rule.id}_${match.nodeId}`,
        kind: "transition_rule",
        sourceId: rule.id,
        atom: {
          predicate: "selected_action",
          args: [
            { kind: "literal", value: resolved.resolved.action },
            { kind: "nodeId", nodeId: match.nodeId }
          ]
        },
        truth: "true",
        bindings: { ...matched.bindings },
        layer: rule.layer,
        evidenceGrade: rule.evidenceGrade,
        children: [
          ...matched.derivationSteps,
          {
            id: `addr_${String(workingMemory.stepIndex)}_${match.nodeId}`,
            kind: "observation",
            sourceId: "planner.target_address_match",
            atom: addressAtom,
            truth: "true",
            bindings: {},
            layer: "l3_task",
            evidenceGrade: "observed_fact",
            children: []
          }
        ]
      }
    });
  }
  if (candidates.length === 0) return undefined;
  candidates.sort(compareScoredCandidates);
  return candidates[0];
}
