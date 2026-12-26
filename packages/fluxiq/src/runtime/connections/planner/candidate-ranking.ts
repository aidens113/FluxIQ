import type { AchieveFactsGoalSpec, ContrastiveRunnerUp, DerivationStep, ExtractDataGoalSpec, ForEachGoalSpec, GoalSpec } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { analyzeText } from "../grounding/index.ts";
import type { InferenceState } from "../inference/index.ts";
import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "../working-memory/index.ts";
import { isOptionParamKey, isOptionSelectAction, matchOptionFromList } from "./action-spec.ts";
import { buildBatchReadKey, extractForEachSourceItems, isNodeGroundedWithConcept, type ScoredCandidate } from "./candidate-eval.ts";
import { extractAndShapeRecords } from "./extraction-engine.ts";
import { getEvidenceGradeRank, getLayerRank } from "../knowledge-base/index.ts";
import { compareCandidatesWithSoftBonus, computeSoftCollectionBonus, computeSoftTargetBonus } from "./scoring.ts";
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

const isCollectionDataAction = (env: Environment | undefined, actionName: string): boolean => {
  if (env === undefined || !Object.hasOwn(env.actions, actionName)) return false;
  const def = env.actions[actionName];
  return def?.returns === "data" && def.offeredOn !== "shown";
};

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
  if (!isCollectionDataAction(environment, candidate.action.action)) return 0;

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
  readonly nextBatchHops: number;
  readonly pagesEntered: number;
  readonly sameViewListsRead: number;
  readonly sameViewReadTargetIds: ReadonlySet<string>;
  readonly unreadListCount: number;
  readonly hasUnreadListOnCurrentView: boolean;
};

const NEXT_BATCH_ACTION_NAMES = new Set<string>(["next_page", "next_batch"]);
const NEXT_BATCH_RULE_ID_RE = /(?:^|[._-])next[-_](?:page|batch)(?:$|[._-]|\d)/i;

function isNextBatchActionName(
  actionName: string,
  kb: CompiledKnowledgeBase | undefined
): boolean {
  if (NEXT_BATCH_ACTION_NAMES.has(actionName.toLowerCase())) return true;
  if (kb === undefined) return false;
  return kb.isSubtypeOf(actionName, "next_batch") || kb.isSubtypeOf(actionName, "next_page");
}

function hasNextBatchDerivationStep(
  steps: readonly DerivationStep[] | undefined,
  seen: Set<object>
): boolean {
  if (steps === undefined) return false;
  for (const step of steps) {
    if (seen.has(step)) continue;
    seen.add(step);
    const concept = step.atom.args[1]?.kind === "literal" ? step.atom.args[1].value : undefined;
    if (
      step.atom.predicate === "phrase_concept" &&
      step.truth === "true" &&
      (concept === "next_batch" || concept === "next_page") &&
      step.atom.args[2]?.kind === "literal" &&
      step.atom.args[2].value !== "negative"
    ) {
      return true;
    }
    if (hasNextBatchDerivationStep(step.children, seen)) return true;
  }
  return false;
}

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
  readonly kb?: CompiledKnowledgeBase | undefined;
}): ViewReadProgress {
  const { history, trackingState, readCollectionKeys, workingMemory, inferenceState, environment, kb } = params;
  const actionKind = (entry: ActionHistoryEntry): "collection" | "passive" | "other" => {
    if (environment !== undefined && Object.hasOwn(environment.actions, entry.action)) {
      const def = environment.actions[entry.action];
      if (def?.returns === "data") return def.offeredOn === "shown" ? "passive" : "collection";
      return "other";
    }
    return entry.dataReturned !== undefined ? "collection" : "other";
  };

  let distinctPagesRead = 0, nextBatchHops = 0;
  let sawAnyHistoryDataRead = false, sawNonDataSinceLastRead = true;
  const sameViewReadTargetIds = new Set<string>();

  for (const entry of history ?? []) {
    const kind = actionKind(entry);
    if (kind === "collection" && entry.dataReturned !== undefined) {
      sawAnyHistoryDataRead = true;
      if (sawNonDataSinceLastRead) {
        distinctPagesRead += 1;
        sameViewReadTargetIds.clear();
        sawNonDataSinceLastRead = false;
      }
      sameViewReadTargetIds.add(entry.targetNodeId ?? "view");
    } else if (kind === "other") {
      sawNonDataSinceLastRead = true;
      if (sawAnyHistoryDataRead) sameViewReadTargetIds.clear();
      if (isNextBatchActionName(entry.action, kb)) nextBatchHops += 1;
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

  const pagesEntered = Math.max(distinctPagesRead, nextBatchHops > 0 ? nextBatchHops + 1 : 0);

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
      if (!node.actions.some((act) => isCollectionDataAction(environment, act))) continue;
      const key = buildBatchReadKey(workingMemory.stateSignature, node.nodeId);
      if (readCollectionKeys.has(key) || sameViewReadTargetIds.has(node.nodeId)) continue;
      unreadListCount += 1;
    }
  }

  return {
    distinctPagesRead, nextBatchHops, pagesEntered, sameViewListsRead: sameViewReadTargetIds.size,
    sameViewReadTargetIds, unreadListCount, hasUnreadListOnCurrentView: unreadListCount > 0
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
    isNodeGroundedWithConcept(workingMemory, candidate.action.targetNodeId, "next_page") ||
    isNextBatchActionName(candidate.action.action, kb) ||
    NEXT_BATCH_RULE_ID_RE.test(candidate.ruleId)
  ) {
    return true;
  }
  const targetNodeId = candidate.action.targetNodeId;
  if (targetNodeId !== undefined) {
    const rel = workingMemory.nodes.get(targetNodeId)?.attributes.rel;
    if (typeof rel === "string" && rel.trim().toLowerCase() === "next") return true;
  }
  return hasNextBatchDerivationStep(candidate.derivationStep.children, new Set<object>());
}

/** Returns a suppression detail string when `next_batch` progression must be blocked. */
export function getNextBatchSuppressionReason(params: {
  readonly activeGoal: GoalSpec;
  readonly forEachTarget: ForEachGoalSpec | undefined;
  readonly sourcePayloads: readonly JsonValue[];
  readonly inferenceState: InferenceState;
  readonly workingMemory: WorkingMemoryState;
  readonly distinctPagesRead: number;
  readonly pagesEntered?: number | undefined;
  readonly forEachPhase?: string | undefined;
  readonly inputBindings: Readonly<Record<string, JsonValue>>;
}): string | undefined {
  const {
    activeGoal, forEachTarget, sourcePayloads, inferenceState, workingMemory,
    distinctPagesRead, pagesEntered, forEachPhase, inputBindings
  } = params;
  const effectivePagesEntered = Math.max(distinctPagesRead, pagesEntered ?? 0);
  if (activeGoal.kind === "extract_data") {
    const batchLimit = activeGoal.extraction?.batchLimit;
    if (batchLimit !== undefined && batchLimit <= 1) {
      return `Pagination suppressed because batchLimit (${String(batchLimit)}) restricts extraction to a single view.`;
    }
    if (batchLimit !== undefined && effectivePagesEntered >= batchLimit) {
      return `Pagination suppressed because views read/entered (${String(effectivePagesEntered)}) reached batchLimit (${String(batchLimit)}).`;
    }
  }
  if (forEachTarget !== undefined && sourcePayloads.length > 0) {
    const sourceBatchLimit = forEachTarget.source.extraction?.batchLimit;
    if (sourceBatchLimit !== undefined && forEachPhase !== "run_item_goal") {
      if (sourceBatchLimit <= 1) {
        return `Pagination suppressed because for_each.source batchLimit (${String(sourceBatchLimit)}) restricts extraction to a single view.`;
      }
      if (effectivePagesEntered >= sourceBatchLimit) {
        return `Pagination suppressed because views read/entered (${String(effectivePagesEntered)}) reached for_each.source batchLimit (${String(sourceBatchLimit)}).`;
      }
    }
    const forEachLimit = forEachTarget.limit ?? forEachTarget.source.extraction?.rowLimit;
    if (forEachLimit !== undefined) {
      const source = forEachTarget.source;
      const sourceHasFilter = source.filter !== undefined || (source.constraints?.length ?? 0) > 0;
      const sourceHasVerify = (source.verify?.length ?? 0) > 0;
      if (!sourceHasFilter && !sourceHasVerify) {
        if (extractForEachSourceItems(sourcePayloads).length >= forEachLimit) {
          return `Pagination suppressed because for_each.source already collected at least ${String(forEachLimit)} item(s).`;
        }
      } else {
        const shaped = extractAndShapeRecords({
          goal: source,
          payloads: sourcePayloads,
          inferenceState,
          workingMemory,
          inputBindings: { ...inputBindings, ...(source.inputBindings ?? {}) }
        });
        if (shaped.rows.length >= forEachLimit) {
          return `Pagination suppressed because for_each.source already matched at least ${String(forEachLimit)} item(s).`;
        }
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

const READ_ONLY_VIEW_STATES = new Set<string>([
  "search_results", "sorted_results", "filtered_results", "results", "list_view",
  "detail_view", "section_view", "category_view", "directory_view", "catalog_view",
  "article_view", "search_page", "results_page"
]);
const READ_ONLY_CONTEXT_KEYS = new Set<string>([
  "screen", "section", "sorted", "sort", "filter", "filtered", "category",
  "route", "path", "url", "view", "query", "heading", "mode"
]);
const READ_ONLY_GOAL_PREDICATES = new Set<string>([
  "sort_applied", "filter_applied", "search_applied", "section_opened", "view_opened",
  "results_visible", "navigated_to", "at_section", "active_section", "active_sort", "active_filter"
]);
const WRITE_GOAL_INTENT_RE =
  /(?:^|[\s._-])(?:purchase|buy|order|cart|basket|checkout|pay|payment|commit|submit|publish|create|update|edit|delete|remove|purge|archive|send|transfer|approve|confirm|triage|save|upload|book|reserve|subscribe|unsubscribe|enroll|register|signup|sign_up|login|log_in|auth|credential|passcode|verify|workflow_status|owned|form_submitted|form_completed)(?:$|[\s._-])/i;
const WRITE_RULE_OR_ACTION_RE =
  /(?:^|[\s._-])(?:add[-_]?to[-_]?(?:cart|basket)|order[-_]?from[-_]?(?:product|item)[-_]?card|proceed[-_]?(?:to[-_]?)?checkout|submit[-_]?(?:form|order|post|review|comment|entry|application)|confirm[-_]?order|commit[-_]?order|place[-_]?order|complete[-_]?triage|remove[-_]?item|delete|purge|publish|purchase|buy[-_]?now|checkout|apply[-_]?coupon|transfer[-_]?funds|save[-_]?changes|create[-_]?account|sign[-_]?up|log[-_]?in|sign[-_]?in|register|subscribe|unsubscribe|upload|send[-_]?message|reply|upvote|downvote|bookmark|flag|report)(?:$|[\s._-])/i;
const WRITE_CONCEPT_NAMES = new Set<string>([
  "add_to_cart", "add_to_basket", "proceed_checkout", "confirm_order", "commit_order",
  "submit_form", "triage_flag", "remove_item", "delete_item", "publish", "purchase",
  "save_changes", "transfer_funds", "approve", "upload", "create_account", "sign_up",
  "login", "logout", "subscribe", "unsubscribe", "follow", "unfollow", "like", "dislike",
  "upvote", "downvote", "flag", "report", "reply", "post_comment"
]);

/** Returns true when a goal represents purely read-only extraction, drill-down, or view navigation. */
export function isReadOnlyGoal(goal: GoalSpec): boolean {
  if (goal.kind === "extract_data") return true;
  if (goal.kind === "for_each") return isReadOnlyGoal(goal.source) && isReadOnlyGoal(goal.itemGoal);
  if (goal.kind === "sequence") return goal.steps.every(isReadOnlyGoal);
  if (goal.kind === "any_of") return goal.alternatives.length > 0 && goal.alternatives.every(isReadOnlyGoal);
  if (goal.id !== undefined && WRITE_GOAL_INTENT_RE.test(goal.id)) return false;
  for (const key of Object.keys(goal.inputBindings ?? {})) {
    if (WRITE_GOAL_INTENT_RE.test(key)) return false;
  }
  if (goal.facts.length === 0) return false;
  let sawReadOnlyFact = false;
  for (const clause of goal.facts) {
    const pred = clause.atom.predicate;
    if (WRITE_GOAL_INTENT_RE.test(pred)) return false;
    if ((clause.expectedTruth ?? "true") !== "true") continue;
    if (pred === "view_state") {
      const stateArg = clause.atom.args[0];
      if (stateArg?.kind !== "literal" || typeof stateArg.value !== "string") return false;
      if (!READ_ONLY_VIEW_STATES.has(stateArg.value.toLowerCase())) return false;
      sawReadOnlyFact = true;
    } else if (pred === "view_context") {
      const keyArg = clause.atom.args[0];
      const valArg = clause.atom.args[1];
      if (keyArg?.kind !== "literal" || typeof keyArg.value !== "string") return false;
      const lowerKey = keyArg.value.toLowerCase();
      if (!READ_ONLY_CONTEXT_KEYS.has(lowerKey)) return false;
      if (lowerKey === "screen" && valArg?.kind === "literal" && typeof valArg.value === "string" && WRITE_GOAL_INTENT_RE.test(valArg.value)) {
        return false;
      }
      sawReadOnlyFact = true;
    } else if (READ_ONLY_GOAL_PREDICATES.has(pred)) {
      sawReadOnlyFact = true;
    } else {
      return false;
    }
  }
  return sawReadOnlyFact;
}

function hasPositiveWriteConcept(steps: readonly DerivationStep[] | undefined, seen: Set<object>): boolean {
  if (steps === undefined) return false;
  for (const step of steps) {
    if (seen.has(step)) continue;
    seen.add(step);
    const concept = step.atom.args[1]?.kind === "literal" ? step.atom.args[1].value : undefined;
    const polarity = step.atom.args[2]?.kind === "literal" ? step.atom.args[2].value : undefined;
    if (
      step.atom.predicate === "phrase_concept" &&
      step.truth === "true" &&
      typeof concept === "string" &&
      WRITE_CONCEPT_NAMES.has(concept) &&
      polarity !== "negative"
    ) {
      return true;
    }
    if (hasPositiveWriteConcept(step.children, seen)) return true;
  }
  return false;
}

function getReadOnlySafetyBlockReason(
  candidate: ScoredCandidate,
  activeGoal: GoalSpec,
  workingMemory: WorkingMemoryState
): string | undefined {
  if (candidate.action.safety === "read_only") return undefined;
  if (candidate.action.safety === "lasting") {
    return `Lasting action "${candidate.action.action}" blocked during read-only goal.`;
  }
  if (
    WRITE_RULE_OR_ACTION_RE.test(candidate.ruleId) ||
    WRITE_RULE_OR_ACTION_RE.test(candidate.action.action) ||
    hasPositiveWriteConcept(candidate.derivationStep.children, new Set<object>())
  ) {
    return `Reversible side-effecting rule "${candidate.ruleId}" (${candidate.action.action}) blocked during read-only goal.`;
  }
  const targetNodeId = candidate.action.targetNodeId;
  if (targetNodeId !== undefined) {
    for (const obs of workingMemory.observationsByNodeId.get(targetNodeId) ?? []) {
      const concept = obs.args[1]?.kind === "literal" ? obs.args[1].value : undefined;
      const polarity = obs.args[2]?.kind === "literal" ? obs.args[2].value : undefined;
      if (
        obs.predicate === "phrase_concept" &&
        obs.truth === "true" &&
        typeof concept === "string" &&
        WRITE_CONCEPT_NAMES.has(concept) &&
        polarity !== "negative"
      ) {
        return `Reversible side-effecting rule "${candidate.ruleId}" (${candidate.action.action}) blocked during read-only goal.`;
      }
    }
  }
  return undefined;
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
    distinctPagesRead: viewReadProgress.distinctPagesRead, pagesEntered: viewReadProgress.pagesEntered,
    forEachPhase, inputBindings
  });
  let ranked = [...params.candidates];
  const rejectCandidate = (
    cand: ScoredCandidate, reason: ContrastiveRunnerUp["reason"], detail: string
  ): false => {
    runnerUps.push({
      ruleId: cand.ruleId, ruleKind: cand.ruleKind, layer: cand.layer,
      evidenceGrade: cand.evidenceGrade, reason, scoreBreakdown: cand.scoreBreakdown, detail
    });
    return false;
  };
  if (suppressNextReason !== undefined) {
    ranked = ranked.filter((cand) =>
      !isNextBatchCandidate(cand, workingMemory, kb) || rejectCandidate(cand, "precondition_false", suppressNextReason)
    );
  }
  const readOnlyActiveGoal = isReadOnlyGoal(activeGoal);
  if (readOnlyActiveGoal) {
    ranked = ranked.filter((cand) => {
      const blockReason = getReadOnlySafetyBlockReason(cand, activeGoal, workingMemory);
      return blockReason === undefined || rejectCandidate(cand, "blocked_by_safety", blockReason);
    });
  }
  if (forEachPhase === "open_next_item" && hasTargetItem) return ranked;
  if (activeGoal.kind === "extract_data") {
    const capReached = viewReadProgress.sameViewListsRead >= MAX_SAME_VIEW_LIST_READS;
    ranked = ranked.filter((cand) => {
      if (!isCollectionDataAction(environment, cand.action.action)) return true;
      const targetKey = cand.action.targetNodeId ?? "view";
      if (viewReadProgress.sameViewReadTargetIds.has(targetKey)) {
        return rejectCandidate(cand, "cycle_detected", `List target "${targetKey}" was already read on the current view.`);
      }
      if (capReached) {
        return rejectCandidate(cand, "precondition_false", `Same-view list read limit (${String(MAX_SAME_VIEW_LIST_READS)}) reached on the current view.`);
      }
      return true;
    });
  }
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
    if (readOnlyActiveGoal && getLayerRank(left.layer) === getLayerRank(right.layer)) {
      if ((left.action.safety === "read_only") !== (right.action.safety === "read_only")) {
        return left.action.safety === "read_only" ? -1 : 1;
      }
    }
    if (activeGoal.kind === "extract_data") {
      const leftReads = isCollectionDataAction(environment, left.action.action);
      const rightReads = isCollectionDataAction(environment, right.action.action);
      const leftNext = isNextBatchCandidate(left, workingMemory, kb);
      const rightNext = isNextBatchCandidate(right, workingMemory, kb);
      if (!alreadyReadThisView || preferUnreadList) {
        if (leftReads && rightNext) return -1;
        if (rightReads && leftNext) return 1;
      } else if (leftNext && rightReads) return -1;
      else if (rightNext && leftReads) return 1;
      if (
        leftReads && rightReads && getLayerRank(left.layer) === getLayerRank(right.layer) &&
        getEvidenceGradeRank(left.evidenceGrade) === getEvidenceGradeRank(right.evidenceGrade) &&
        getAlignmentCount(left) === getAlignmentCount(right)
      ) {
        const lData = dataCollectionScores.get(left) ?? 0, rData = dataCollectionScores.get(right) ?? 0;
        const cmp = compareCandidatesWithSoftBonus(left.scoreBreakdown.totalScore, lData, computeSoftCollectionBonus(lData), right.scoreBreakdown.totalScore, rData, computeSoftCollectionBonus(rData));
        if (cmp !== 0) return cmp;
      }
    }
    if (
      activeGoal.kind === "achieve_facts" && activeGoal.select === undefined && left.action.action === right.action.action &&
      getLayerRank(left.layer) === getLayerRank(right.layer) &&
      getEvidenceGradeRank(left.evidenceGrade) === getEvidenceGradeRank(right.evidenceGrade) &&
      getAlignmentCount(left) === getAlignmentCount(right)
    ) {
      const lTarget = targetMatchScores.get(left) ?? 0, rTarget = targetMatchScores.get(right) ?? 0;
      const cmp = compareCandidatesWithSoftBonus(left.scoreBreakdown.totalScore, lTarget, computeSoftTargetBonus(lTarget), right.scoreBreakdown.totalScore, rTarget, computeSoftTargetBonus(rTarget));
      if (cmp !== 0) return cmp;
    }
    return fallbackCompare(left, right);
  });
  return ranked;
}
