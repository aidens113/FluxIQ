import type { AchieveFactsGoalSpec, ExtractDataGoalSpec, GoalSpec } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import { analyzeText } from "../grounding/index.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "../working-memory/index.ts";
import { isOptionParamKey, isOptionSelectAction, matchOptionFromList } from "./action-spec.ts";
import type { ScoredCandidate } from "./candidate-eval.ts";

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
