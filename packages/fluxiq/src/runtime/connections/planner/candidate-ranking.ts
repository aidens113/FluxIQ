import type { AchieveFactsGoalSpec, ContrastiveRunnerUp, ExtractDataGoalSpec, ForEachGoalSpec, GoalSpec } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { analyzeText } from "../grounding/index.ts";
import type { InferenceState } from "../inference/index.ts";
import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "../working-memory/index.ts";
import { isOptionParamKey, isOptionSelectAction, matchOptionFromList } from "./action-spec.ts";
import {
  buildBatchReadKey, extractForEachSourceItems, isNodeGroundedWithConcept
} from "./candidate-eval.ts";
import type { ScoredCandidate } from "./candidate-eval.ts";
import { extractAndShapeRecords } from "./extraction-engine.ts";
import { getLayerRank } from "../knowledge-base/index.ts";
import type { ActionHistoryEntry, SymbolicRunTrackingState } from "./types.ts";

const STOP_WORDS = new Set<string>([
  "a", "an", "the", "of", "to", "in", "for", "and", "or", "by", "on", "is", "at", "as", "with", "from"
]);

const GENERIC_GOAL_LITERALS = new Set<string>([
  "true", "false", "yes", "no", "ok", "done", "ready", "completed", "verified", "confirmed",
  "triaged", "active", "entered", "filled", "empty", "required", "available", "blocked",
  "screen", "section", "sorted", "status", "path", "url", "view", "results", "default"
]);

const TARGET_BINDING_KEY_RE = /(?:target|section|label|text|control|option|sort|query|category|name|heading|order|item|route|destination)/i;

const ACTIONABLE_CONTROL_ROLES = new Set<string>([
  "control", "button", "link", "tab", "menuitem", "option", "nav", "navigation",
  "field", "input", "search", "searchbox", "textbox", "combobox", "listbox", "select",
  "checkbox", "radio", "switch", "item"
]);

const DATA_CONTAINER_ROLES = new Set<string>([
  "grid", "datagrid", "table", "rowgroup", "feed", "results"
]);

const GENERAL_LIST_ROLES = new Set<string>([
  "list", "section", "main", "article"
]);

const CHROME_CONTAINER_ROLES = new Set<string>([
  "nav", "navigation", "menu", "menubar", "toolbar", "footer", "contentinfo",
  "banner", "header", "complementary", "aside", "breadcrumb"
]);

const CHROME_LABEL_TOKENS = new Set<string>([
  "nav", "navigation", "menu", "footer", "sponsor", "sponsors", "breadcrumb",
  "sidebar", "cookie", "cookies", "related"
]);

const NODE_TEXT_ATTRS = ["label", "title", "text", "name", "caption", "heading", "display"] as const;

function extractRoleTokens(node: WorkingMemoryNodeSnapshot): ReadonlySet<string> {
  const tokens = new Set<string>();
  for (const attrName of ["role", "kind"] as const) {
    const raw = node.attributes[attrName];
    if (typeof raw !== "string" || raw.trim().length === 0) continue;
    for (const part of raw.toLowerCase().split(/[[\]\s,:/_-]+/)) {
      if (part.length > 0) tokens.add(part);
    }
  }
  return tokens;
}

function hasAnyToken(tokens: ReadonlySet<string>, target: ReadonlySet<string>): boolean {
  for (const token of tokens) {
    if (target.has(token)) return true;
  }
  return false;
}

function collectAchieveTargetStrings(goal: AchieveFactsGoalSpec): readonly string[] {
  const values: string[] = [];
  const seen = new Set<string>();
  const push = (raw: JsonValue | undefined): void => {
    if (typeof raw !== "string") return;
    const trimmed = raw.trim();
    if (trimmed.length < 2) return;
    const norm = trimmed.toLowerCase();
    if (GENERIC_GOAL_LITERALS.has(norm) || seen.has(norm)) return;
    seen.add(norm);
    values.push(trimmed);
  };

  for (const [key, value] of Object.entries(goal.inputBindings ?? {})) {
    if (TARGET_BINDING_KEY_RE.test(key)) push(value);
  }
  for (const clause of goal.facts) {
    if ((clause.expectedTruth ?? "true") !== "true") continue;
    for (const arg of clause.atom.args) {
      if (arg.kind === "literal") push(arg.value);
    }
  }
  return values;
}

function scoreTextAgainstTargets(text: string, targets: readonly string[]): number {
  const nodeAnalyzed = analyzeText(text);
  const nodeNorm = nodeAnalyzed.normalized;
  if (nodeNorm.length === 0) return 0;
  const nodeTokens = new Set<string>(
    [...nodeAnalyzed.tokens, ...nodeAnalyzed.lemmas].filter((t) => t.length > 1 && !STOP_WORDS.has(t))
  );
  const nodeTokenCount = nodeAnalyzed.tokens.length;
  let best = 0;

  for (const target of targets) {
    const tAnalyzed = analyzeText(target);
    const tNorm = tAnalyzed.normalized;
    if (tNorm.length === 0) continue;
    const tWords = [...new Set(tAnalyzed.tokens.filter((t) => t.length > 1 && !STOP_WORDS.has(t)))];
    let score = 0;
    if (nodeNorm === tNorm) {
      score = 40;
    } else if (` ${nodeNorm} `.includes(` ${tNorm} `)) {
      score = 25;
    } else if (nodeNorm.startsWith(tNorm)) {
      score = 15;
    } else if (tWords.length > 0) {
      let overlap = 0;
      for (const word of tWords) {
        if (nodeTokens.has(word)) overlap += 1;
      }
      if (overlap === tWords.length) score = 12;
      else if (overlap > 0) score = overlap * 4;
    }
    if (score > 0) {
      const extraTokens = Math.max(0, nodeTokenCount - tAnalyzed.tokens.length);
      if (extraTokens === 0) score += 4;
      else if (extraTokens <= 2) score += 2;
    }
    if (score > best) best = score;
  }
  return best;
}

/**
 * Scores how strongly an `achieve_facts` candidate matches the active goal's target
 * label/section/sort option on an actionable control (exact > word > prefix > overlap).
 * Returns 0 when `activeGoal` is not an unconstrained `achieve_facts` step.
 */
export function scoreCandidateTargetMatch(
  candidate: ScoredCandidate,
  activeGoal: GoalSpec,
  workingMemory: WorkingMemoryState
): number {
  if (activeGoal.kind !== "achieve_facts" || activeGoal.select !== undefined) return 0;
  const targetNodeId = candidate.action.targetNodeId;
  if (targetNodeId === undefined) return 0;
  const node = workingMemory.nodes.get(targetNodeId);
  if (node === undefined) return 0;

  let score = 0;
  if (isOptionSelectAction(candidate.action.action) && Array.isArray(node.attributes.options)) {
    for (const [key, value] of Object.entries(candidate.action.params)) {
      if (!isOptionParamKey(key) || typeof value !== "string") continue;
      const optMatch = matchOptionFromList(node.attributes.options, value);
      if (optMatch !== undefined) {
        score = Math.max(score, optMatch.score);
      }
    }
  }

  const targets = collectAchieveTargetStrings(activeGoal);
  if (targets.length > 0) {
    let bestTextScore = 0;
    for (const attr of NODE_TEXT_ATTRS) {
      const value = node.attributes[attr];
      if (typeof value === "string" && value.trim().length > 0) {
        bestTextScore = Math.max(bestTextScore, scoreTextAgainstTargets(value, targets));
      }
    }
    if (bestTextScore > 0) {
      const roleTokens = extractRoleTokens(node);
      if (hasAnyToken(roleTokens, ACTIONABLE_CONTROL_ROLES)) {
        bestTextScore += 6;
      }
      score += bestTextScore;
    }
  }

  return score;
}

function collectNodeAndHeaderText(
  node: WorkingMemoryNodeSnapshot,
  workingMemory: WorkingMemoryState
): readonly string[] {
  const parts: string[] = [];
  for (const attr of [...NODE_TEXT_ATTRS, "columns", "headers"] as const) {
    const raw = node.attributes[attr];
    if (typeof raw === "string" && raw.trim().length > 0) parts.push(raw);
    else if (Array.isArray(raw)) {
      for (const item of raw) {
        if (typeof item === "string" && item.trim().length > 0) parts.push(item);
      }
    }
  }
  for (const childId of node.childIds) {
    const child = workingMemory.nodes.get(childId);
    if (child === undefined) continue;
    for (const attr of NODE_TEXT_ATTRS) {
      const raw = child.attributes[attr];
      if (typeof raw === "string" && raw.trim().length > 0) parts.push(raw);
    }
  }
  return parts;
}

function measureCollectionItemCount(
  node: WorkingMemoryNodeSnapshot,
  workingMemory: WorkingMemoryState
): number {
  let explicitCount = 0;
  for (const key of ["rowCount", "row_count", "itemCount", "item_count", "count", "length"] as const) {
    const val = node.attributes[key];
    if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
      explicitCount = Math.max(explicitCount, val);
    }
  }
  let rowObsCount = 0;
  for (const childId of node.childIds) {
    const child = workingMemory.nodes.get(childId);
    if (child === undefined) continue;
    const roleTokens = extractRoleTokens(child);
    if (!roleTokens.has("header") && !roleTokens.has("columnheader") && !roleTokens.has("spacer")) {
      rowObsCount += 1;
    }
  }
  return Math.max(explicitCount, rowObsCount, node.childIds.length);
}

/**
 * Scores a data-returning `extract_data` candidate so primary data lists/tables strongly
 * beat tiny nav, footer, or sponsor lists when multiple nodes offer `read_list`.
 */
export function scoreCandidateDataCollection(
  candidate: ScoredCandidate,
  activeGoal: ExtractDataGoalSpec,
  workingMemory: WorkingMemoryState,
  environment: Environment | undefined
): number {
  const actionDef = environment?.actions[candidate.action.action];
  if (actionDef?.returns !== "data") return 0;

  let score = candidate.action.action === "read_list" ? 20 : 0;
  const targetNodeId = candidate.action.targetNodeId;
  if (targetNodeId === undefined) return score;
  const node = workingMemory.nodes.get(targetNodeId);
  if (node === undefined) return score;

  const roleTokens = extractRoleTokens(node);
  if (hasAnyToken(roleTokens, DATA_CONTAINER_ROLES)) score += 15;
  else if (hasAnyToken(roleTokens, GENERAL_LIST_ROLES)) score += 5;

  const isChromeRole = hasAnyToken(roleTokens, CHROME_CONTAINER_ROLES);
  let isChromeLabel = false;
  for (const attr of ["label", "title", "name", "heading"] as const) {
    const raw = node.attributes[attr];
    if (typeof raw !== "string" || raw.trim().length === 0) continue;
    for (const tok of analyzeText(raw).tokens) {
      if (CHROME_LABEL_TOKENS.has(tok)) {
        isChromeLabel = true;
        break;
      }
    }
  }
  if (isChromeRole || isChromeLabel) score -= 25;

  const itemCount = measureCollectionItemCount(node, workingMemory);
  score += itemCount > 0 ? Math.round(Math.log2(itemCount + 1) * 10) : -5;

  const textParts = collectNodeAndHeaderText(node, workingMemory);
  const combinedTokens = new Set<string>();
  const combinedNorms: string[] = [];
  for (const part of textParts) {
    const analyzed = analyzeText(part);
    if (analyzed.normalized.length > 0) combinedNorms.push(analyzed.normalized);
    for (const tok of [...analyzed.tokens, ...analyzed.lemmas]) {
      if (tok.length > 1 && !STOP_WORDS.has(tok)) combinedTokens.add(tok);
    }
  }

  const sourceHint = activeGoal.extraction?.sourceHint;
  if (sourceHint !== undefined && sourceHint.trim().length > 0) {
    const hintAnalyzed = analyzeText(sourceHint);
    if (hintAnalyzed.normalized.length > 0 && combinedNorms.some((n) => n.includes(hintAnalyzed.normalized))) {
      score += 30;
    }
    for (const tok of hintAnalyzed.lemmas) {
      if (tok.length > 1 && !STOP_WORDS.has(tok) && combinedTokens.has(tok)) {
        score += 10;
      }
    }
  }

  for (const field of activeGoal.fields) {
    const fAnalyzed = analyzeText(field.replace(/_/g, " "));
    const matched = fAnalyzed.lemmas.some(
      (tok) => tok.length > 1 && !STOP_WORDS.has(tok) && combinedTokens.has(tok)
    );
    if (matched) score += 6;
  }

  return score;
}

/** Maximum distinct list containers read on a single view before stopping under batchLimit. */
export const MAX_SAME_VIEW_LIST_READS = 6;

/** Per-view vs cross-view read progress used to prevent premature batchLimit refutation. */
export type ViewReadProgress = {
  readonly distinctPagesRead: number;
  readonly sameViewListsRead: number;
  readonly sameViewReadTargetIds: ReadonlySet<string>;
  readonly unreadListCount: number;
  readonly hasUnreadListOnCurrentView: boolean;
};

/**
 * Counts distinct view-epochs read (separating same-view multi-list reads from cross-view
 * pagination) and whether unread data-returning containers remain on the active view.
 */
export function computeViewReadProgress(params: {
  readonly history: readonly ActionHistoryEntry[] | undefined;
  readonly trackingState: SymbolicRunTrackingState | undefined;
  readonly readCollectionKeys: ReadonlySet<string>;
  readonly workingMemory: WorkingMemoryState;
  readonly inferenceState: InferenceState;
  readonly environment: Environment | undefined;
}): ViewReadProgress {
  const { history, trackingState, readCollectionKeys, workingMemory, inferenceState, environment } = params;
  const isDataAction = (entry: ActionHistoryEntry): boolean => {
    const def = environment?.actions[entry.action];
    if (def !== undefined) return def.returns === "data";
    return entry.dataReturned !== undefined;
  };

  let distinctPagesRead = 0;
  let sawAnyHistoryDataRead = false;
  let sawNonDataSinceLastRead = true;
  const sameViewReadTargetIds = new Set<string>();

  for (const entry of history ?? []) {
    if (isDataAction(entry) && entry.dataReturned !== undefined) {
      sawAnyHistoryDataRead = true;
      if (sawNonDataSinceLastRead) {
        distinctPagesRead += 1;
        sameViewReadTargetIds.clear();
        sawNonDataSinceLastRead = false;
      }
      sameViewReadTargetIds.add(entry.targetNodeId ?? "view");
    } else if (!isDataAction(entry)) {
      sawNonDataSinceLastRead = true;
      if (sawAnyHistoryDataRead) sameViewReadTargetIds.clear();
    }
  }

  const currentPrefix = `${workingMemory.stateSignature}::`;
  for (const key of readCollectionKeys) {
    if (key.startsWith(currentPrefix)) {
      const targetId = key.slice(currentPrefix.length);
      sameViewReadTargetIds.add(targetId.length > 0 ? targetId : "view");
    }
  }

  if (!sawAnyHistoryDataRead) {
    const distinctStateSigs = new Set<string>();
    for (const key of readCollectionKeys) {
      const sep = key.indexOf("::");
      if (sep > 0) distinctStateSigs.add(key.slice(0, sep));
    }
    if (distinctStateSigs.size > 0) distinctPagesRead = distinctStateSigs.size;
    else if ((trackingState?.batchReadStateKeys?.size ?? 0) > 0) {
      distinctPagesRead = trackingState!.batchReadStateKeys!.size;
    } else if ((trackingState?.batchesRead ?? 0) > 0) {
      distinctPagesRead = trackingState!.batchesRead!;
    }
  }

  let unreadListCount = 0;
  if (environment !== undefined) {
    const unavailableNodes = new Set<string>();
    for (const fact of inferenceState.derivedFactsByPredicate.get("control_unavailable") ?? []) {
      if (fact.truth !== "true") continue;
      const arg = fact.args[0];
      if (arg?.kind === "nodeId") unavailableNodes.add(arg.nodeId);
    }
    for (const node of workingMemory.nodes.values()) {
      if (node.attributes.disabled === true || node.attributes.hidden === true) continue;
      if (unavailableNodes.has(node.nodeId)) continue;
      if (!node.actions.some((act) => environment.actions[act]?.returns === "data")) continue;
      const key = buildBatchReadKey(workingMemory.stateSignature, node.nodeId);
      if (readCollectionKeys.has(key) || sameViewReadTargetIds.has(node.nodeId)) continue;
      unreadListCount += 1;
    }
  }

  return {
    distinctPagesRead,
    sameViewListsRead: sameViewReadTargetIds.size,
    sameViewReadTargetIds,
    unreadListCount,
    hasUnreadListOnCurrentView: unreadListCount > 0
  };
}

/** Returns true when a candidate advances extraction to a subsequent batch/view. */
export function isNextBatchCandidate(
  candidate: ScoredCandidate,
  workingMemory: WorkingMemoryState,
  kb: CompiledKnowledgeBase
): boolean {
  if (
    isNodeGroundedWithConcept(workingMemory, candidate.action.targetNodeId, "next_batch") ||
    kb.isSubtypeOf(candidate.action.action, "next_batch")
  ) {
    return true;
  }
  return (
    candidate.derivationStep.children?.some(
      (child) =>
        child.atom.predicate === "phrase_concept" &&
        child.truth === "true" &&
        child.atom.args[1]?.kind === "literal" &&
        child.atom.args[1].value === "next_batch" &&
        child.atom.args[2]?.kind === "literal" &&
        child.atom.args[2].value !== "negative"
    ) === true
  );
}

/** Returns a suppression detail string when `next_batch` progression must be blocked. */
export function getNextBatchSuppressionReason(params: {
  readonly activeGoal: GoalSpec;
  readonly forEachTarget: ForEachGoalSpec | undefined;
  readonly sourcePayloads: readonly JsonValue[];
  readonly inferenceState: InferenceState;
  readonly workingMemory: WorkingMemoryState;
  readonly distinctPagesRead: number;
  readonly inputBindings: Readonly<Record<string, JsonValue>>;
}): string | undefined {
  const { activeGoal, forEachTarget, sourcePayloads, inferenceState, workingMemory, distinctPagesRead, inputBindings } = params;
  if (activeGoal.kind === "extract_data") {
    const batchLimit = activeGoal.extraction?.batchLimit;
    if (batchLimit !== undefined && batchLimit <= 1) {
      return `Pagination suppressed because batchLimit (${String(batchLimit)}) restricts extraction to a single view.`;
    }
    if (batchLimit !== undefined && distinctPagesRead >= batchLimit) {
      return `Pagination suppressed because distinct views read (${String(distinctPagesRead)}) reached batchLimit (${String(batchLimit)}).`;
    }
  }
  if (forEachTarget?.limit !== undefined && sourcePayloads.length > 0) {
    const source = forEachTarget.source;
    const sourceHasFilter = source.filter !== undefined || (source.constraints?.length ?? 0) > 0;
    const sourceHasVerify = (source.verify?.length ?? 0) > 0;
    if (!sourceHasFilter && !sourceHasVerify) {
      if (extractForEachSourceItems(sourcePayloads).length >= forEachTarget.limit) {
        return `Pagination suppressed because for_each.source already collected at least ${String(forEachTarget.limit)} item(s).`;
      }
    } else {
      const shaped = extractAndShapeRecords({
        goal: source,
        payloads: sourcePayloads,
        inferenceState,
        workingMemory,
        inputBindings: { ...inputBindings, ...(source.inputBindings ?? {}) }
      });
      if (shaped.rows.length >= forEachTarget.limit) {
        return `Pagination suppressed because for_each.source already matched at least ${String(forEachTarget.limit)} item(s).`;
      }
    }
  }
  return undefined;
}

/** Returns true when current extracted payloads are empty, missing required fields, or have 0 filtered rows. */
export function extractNeedsMoreDataOnView(
  activeGoal: ExtractDataGoalSpec,
  payloads: readonly JsonValue[],
  inferenceState: InferenceState,
  workingMemory: WorkingMemoryState,
  inputBindings: Readonly<Record<string, JsonValue>>
): boolean {
  const shaped = extractAndShapeRecords({
    goal: activeGoal,
    payloads,
    inferenceState,
    workingMemory,
    inputBindings
  });
  return shaped.dedupedRecordCount === 0 || shaped.missingRequiredFields.length > 0 || shaped.filteredRows.length === 0;
}

/**
 * Suppresses disallowed `next_batch` candidates and orders remaining candidates for
 * `extract_data` / `achieve_facts` steps, preferring unread same-view lists while the
 * active view still needs more data.
 */
export function filterAndRankSymbolicCandidates(params: {
  readonly candidates: readonly ScoredCandidate[];
  readonly activeGoal: GoalSpec;
  readonly forEachTarget: ForEachGoalSpec | undefined;
  readonly forEachPhase: string | undefined;
  readonly hasTargetItem: boolean;
  readonly payloads: readonly JsonValue[];
  readonly sourceDataEndIndex: number | undefined;
  readonly inferenceState: InferenceState;
  readonly workingMemory: WorkingMemoryState;
  readonly kb: CompiledKnowledgeBase;
  readonly environment: Environment | undefined;
  readonly viewReadProgress: ViewReadProgress;
  readonly alreadyReadThisView: boolean;
  readonly inputBindings: Readonly<Record<string, JsonValue>>;
  readonly runnerUps: ContrastiveRunnerUp[];
  readonly getAlignmentCount: (cand: ScoredCandidate) => number;
  readonly fallbackCompare: (left: ScoredCandidate, right: ScoredCandidate) => number;
}): ScoredCandidate[] {
  const {
    activeGoal, forEachTarget, forEachPhase, hasTargetItem, payloads, sourceDataEndIndex,
    inferenceState, workingMemory, kb, environment, viewReadProgress, alreadyReadThisView,
    inputBindings, runnerUps, getAlignmentCount, fallbackCompare
  } = params;
  const sourcePayloads = sourceDataEndIndex !== undefined ? payloads.slice(0, sourceDataEndIndex) : payloads;
  const suppressNextReason = getNextBatchSuppressionReason({
    activeGoal, forEachTarget, sourcePayloads, inferenceState, workingMemory,
    distinctPagesRead: viewReadProgress.distinctPagesRead, inputBindings
  });
  let ranked = [...params.candidates];
  if (suppressNextReason !== undefined) {
    ranked = ranked.filter((cand) => {
      if (!isNextBatchCandidate(cand, workingMemory, kb)) return true;
      runnerUps.push({
        ruleId: cand.ruleId, ruleKind: cand.ruleKind, layer: cand.layer,
        evidenceGrade: cand.evidenceGrade, reason: "precondition_false",
        scoreBreakdown: cand.scoreBreakdown, detail: suppressNextReason
      });
      return false;
    });
  }
  if (forEachPhase === "open_next_item" && hasTargetItem) return ranked;
  const preferUnreadList =
    alreadyReadThisView && activeGoal.kind === "extract_data" &&
    viewReadProgress.hasUnreadListOnCurrentView && viewReadProgress.sameViewListsRead < MAX_SAME_VIEW_LIST_READS &&
    extractNeedsMoreDataOnView(activeGoal, payloads, inferenceState, workingMemory, inputBindings);
  const targetMatchScores = new Map<ScoredCandidate, number>();
  const dataCollectionScores = new Map<ScoredCandidate, number>();
  if (activeGoal.kind === "achieve_facts" && activeGoal.select === undefined) {
    for (const cand of ranked) targetMatchScores.set(cand, scoreCandidateTargetMatch(cand, activeGoal, workingMemory));
  } else if (activeGoal.kind === "extract_data") {
    for (const cand of ranked) dataCollectionScores.set(cand, scoreCandidateDataCollection(cand, activeGoal, workingMemory, environment));
  }
  ranked.sort((left, right) => {
    if (activeGoal.kind === "extract_data") {
      const leftReads = environment?.actions[left.action.action]?.returns === "data";
      const rightReads = environment?.actions[right.action.action]?.returns === "data";
      const leftNext = isNextBatchCandidate(left, workingMemory, kb);
      const rightNext = isNextBatchCandidate(right, workingMemory, kb);
      if (!alreadyReadThisView || preferUnreadList) {
        if (leftReads && rightNext) return -1;
        if (rightReads && leftNext) return 1;
      } else {
        if (leftNext && rightReads) return -1;
        if (rightNext && leftReads) return 1;
      }
      if (
        leftReads && rightReads && getLayerRank(left.layer) === getLayerRank(right.layer) &&
        getAlignmentCount(left) === getAlignmentCount(right) &&
        left.scoreBreakdown.totalScore === right.scoreBreakdown.totalScore
      ) {
        const lData = dataCollectionScores.get(left) ?? 0;
        const rData = dataCollectionScores.get(right) ?? 0;
        if (lData !== rData) return rData - lData;
      }
    }
    if (
      activeGoal.kind === "achieve_facts" && activeGoal.select === undefined &&
      getLayerRank(left.layer) === getLayerRank(right.layer) &&
      getAlignmentCount(left) === getAlignmentCount(right) &&
      (left.ruleId === right.ruleId || left.scoreBreakdown.totalScore === right.scoreBreakdown.totalScore)
    ) {
      const lTarget = targetMatchScores.get(left) ?? 0;
      const rTarget = targetMatchScores.get(right) ?? 0;
      if (lTarget !== rTarget) return rTarget - lTarget;
    }
    return fallbackCompare(left, right);
  });
  return ranked;
}
