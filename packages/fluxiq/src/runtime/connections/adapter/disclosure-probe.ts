import type {
  ActionSafetyLevel, ContrastiveProofTree, GoalFilterExpr, GoalSpec, KnowledgeGap, ViewStateDiff
} from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { environmentActionNodeParams, environmentViewWithoutSecrets } from "@fluxiq/contracts/environment-nodes";
import type {
  Environment, EnvironmentAction, EnvironmentActionCall,
  EnvironmentNodeAttributeMap, EnvironmentNodeAttributeValue, EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import type { FluxNodeTeacherOnGapMode } from "@fluxiq/contracts/fluxnode";
import { analyzeText } from "../grounding/index.ts";
import { runStratifiedInference, type InferenceState } from "../inference/index.ts";
import { compareCodeUnits, type CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import {
  DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES, buildSafeProbeKey, findActionInRecordings,
  resolveKnowledgeGap, type KnowledgeGapResolution, type KnowledgeGapTeacherPort, type SafeProbeCandidate
} from "../knowledge-gap/index.ts";
import { buildActionKey, resolveEffectiveSafety } from "../planner/index.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "../working-memory/index.ts";
import type {
  SymbolicActionDispatchPort, SymbolicFluxNodeRunInput, SymbolicFluxNodeTraceRecording
} from "./types.ts";

const EMPTY_PARAMS: Readonly<Record<string, JsonValue>> = Object.freeze({});
const DISCLOSURE_GOAL_BINDING_KEYS = new Set(["navCategory", "targetSection", "targetQuery", "filterOption", "searchQuery"]);
const DISCLOSURE_TRIGGER_ACTIONS = new Set(["click", "activate"]);
const DISCLOSURE_LABEL_PHRASES = new Set([
  "menu", "browse", "browse all", "categories", "category", "all categories", "navigation",
  "nav", "filters", "filter", "show filters", "departments", "sections", "topics", "shop",
  "more", "show more", "explore", "options", "open menu", "show menu", "view all"
]);
const DISCLOSURE_TEXT_ATTRS = ["label", "name", "text", "title", "heading", "description"] as const;
const FILTER_CUE_WORDS = new Set(["filter", "filters", "facet", "facets", "refine"]);
const HEADER_OR_TOOLBAR_ROLES = new Set(["header", "banner", "toolbar", "menubar", "nav", "navigation"]);
const SEARCH_ROLES = new Set(["searchbox", "search", "search_input", "searchinput"]);
const TEXT_INPUT_ROLES = new Set([
  "textbox", "input", "field", "searchbox", "search", "search_input", "searchinput",
  "combobox", "textarea", "editor", "contenteditable"
]);
const SEARCH_CUE_WORDS = new Set(["search", "find"]);
const OVERLAY_ROLES = new Set(["dialog", "alertdialog", "modal", "popover", "overlay"]);
const POPUP_CONTAINER_ROLES = new Set([
  "listbox", "menu", "dialog", "alertdialog", "popover", "modal", "overlay", "combobox_popup"
]);
const OVERLAY_VIEW_STATES = new Set([
  "overlay", "dialog", "modal", "popup", "popover", "cookie_banner", "interstitial"
]);
const OVERLAY_PREDICATES = new Set([
  "overlay_active", "dialog_active", "modal_active", "overlay_present", "dialog_open", "modal_open"
]);
const LIST_CONTAINER_ROLES = new Set(["list", "grid", "datagrid", "table", "rowgroup", "feed", "results"]);
const REPEATING_ROW_ROLES = new Set(["row", "listitem", "option", "record", "article", "card"]);
const INTERACTIVE_ROLES = new Set([
  "button", "link", "tab", "menuitem", "option", "control", "summary", "checkbox", "radio", "switch"
]);
const TOKEN_STOP_WORDS = new Set([
  "a", "an", "the", "of", "to", "in", "for", "and", "or", "by", "on", "is", "at", "as",
  "be", "with", "from", "into", "that", "this", "all", "true", "false", "null", "none", "http", "https"
]);
const BLOCKED_DISCLOSURE_PATTERN =
  /\b(?:delete|remove|destroy|erase|trash|clear|buy|purchase|pay|order|cart|basket|bag|checkout|subscribe|unsubscribe|sign\s*in|signin|log\s*in|login|sign\s*up|signup|sign\s*out|logout|log\s*out|register|auth|account|submit|publish|post|send|confirm|save|accept|agree|allow\s+all|reject\s+all|consent|decline|cancel|uninstall|reset|deactivate|cookie|cookies)\b/i;

const EXPLICIT_DISCLOSURE_SCORE = 6;
const LABEL_ONLY_DISCLOSURE_SCORE = 2;
const GOAL_MATCH_DISCLOSURE_SCORE = 4;

/** Exploratory progress sample emitted when an active safe probe achieves semantic progress. */
export type ExploratoryProgressSample = SymbolicFluxNodeTraceRecording & {
  readonly progressReasons: readonly string[];
  readonly inputBindings?: Readonly<Record<string, JsonValue>>;
  readonly probeKind: "disclosure" | "keyboard" | "passive";
};

/** Extended run input accepting the optional online exploratory-progress callback. */
export type SymbolicFluxNodeRunInputWithProgress = SymbolicFluxNodeRunInput & {
  readonly onExploratoryProgress?: (sample: ExploratoryProgressSample) => Promise<void> | void;
};

/** Semantic delta computed between pre-probe and post-probe working memory and inference states. */
export type ExploratoryProgressAssessment = {
  readonly progressed: boolean;
  readonly reasons: readonly string[];
  readonly openedUnrelatedOverlay: boolean;
  readonly urlChanged: boolean;
};

/** Merges root and active subgoal input bindings for knowledge-gap probing. */
export function mergeActiveSubgoalForProbe(rootGoal: GoalSpec, activeSubgoal: GoalSpec | undefined): GoalSpec {
  if (activeSubgoal === undefined || activeSubgoal === rootGoal) return rootGoal;
  const mergedInputs: Record<string, JsonValue> = { ...(rootGoal.inputBindings ?? {}), ...(activeSubgoal.inputBindings ?? {}) };
  return { ...activeSubgoal, ...(Object.keys(mergedInputs).length > 0 ? { inputBindings: mergedInputs } : {}) };
}

function visitGoalNodes(goal: GoalSpec, visit: (node: GoalSpec) => void): void {
  visit(goal);
  if (goal.kind === "sequence") {
    for (const step of goal.steps) visitGoalNodes(step, visit);
  } else if (goal.kind === "any_of") {
    for (const alt of goal.alternatives) visitGoalNodes(alt, visit);
  } else if (goal.kind === "for_each") {
    visitGoalNodes(goal.source, visit);
    visitGoalNodes(goal.itemGoal, visit);
  }
}

function hasGoalDisclosureBinding(goal: GoalSpec): boolean {
  let found = false;
  visitGoalNodes(goal, (node) => {
    if (found || node.inputBindings === undefined) return;
    for (const [key, value] of Object.entries(node.inputBindings)) {
      if (!DISCLOSURE_GOAL_BINDING_KEYS.has(key)) continue;
      if ((typeof value === "string" && value.trim().length > 0) || (typeof value !== "string" && value !== null && value !== undefined)) {
        found = true;
        return;
      }
    }
  });
  return found;
}

function goalAllowsRelaxedDisclosureProbe(goal: GoalSpec): boolean {
  let relaxed = false;
  visitGoalNodes(goal, (node) => {
    if (node.kind === "extract_data" || node.kind === "sequence" || node.kind === "for_each") relaxed = true;
  });
  return relaxed;
}

function extractGoalBindingString(goal: GoalSpec, bindingKey: string): string | undefined {
  let found: string | undefined;
  visitGoalNodes(goal, (node) => {
    if (found !== undefined) return;
    const raw = node.inputBindings?.[bindingKey];
    if (typeof raw === "string" && raw.trim().length > 0) found = raw.trim();
  });
  return found;
}

function addTokensFromText(raw: string, out: Set<string>): void {
  const analyzed = analyzeText(raw);
  for (const tok of analyzed.tokens) if (tok.length > 1 && !TOKEN_STOP_WORDS.has(tok)) out.add(tok);
  for (const lem of analyzed.lemmas) if (lem.length > 1 && !TOKEN_STOP_WORDS.has(lem)) out.add(lem);
}

function collectFilterTokens(expr: GoalFilterExpr, out: Set<string>): void {
  if (expr.kind === "and" || expr.kind === "or") {
    for (const child of expr.exprs) collectFilterTokens(child, out);
  } else if (expr.kind === "not") {
    collectFilterTokens(expr.expr, out);
  } else {
    addTokensFromText(expr.field, out);
    for (const target of expr.targetFields ?? []) addTokensFromText(target, out);
    if (expr.value.kind === "literal" && typeof expr.value.value === "string") addTokensFromText(expr.value.value, out);
  }
}

function collectGoalOrSiteTokens(goal: GoalSpec, workingMemory: WorkingMemoryState): ReadonlySet<string> {
  const out = new Set<string>();
  visitGoalNodes(goal, (node) => {
    for (const value of Object.values(node.inputBindings ?? {})) {
      if (typeof value === "string") addTokensFromText(value, out);
    }
    for (const constraint of node.constraints ?? []) {
      addTokensFromText(constraint.field, out);
      for (const target of constraint.targetFields ?? []) addTokensFromText(target, out);
      if (constraint.value.kind === "literal" && typeof constraint.value.value === "string") addTokensFromText(constraint.value.value, out);
    }
    if (node.kind === "achieve_facts") {
      for (const clause of node.facts) {
        for (const arg of clause.atom.args) if (arg.kind === "literal" && typeof arg.value === "string") addTokensFromText(arg.value, out);
      }
    } else if (node.kind === "extract_data") {
      for (const field of node.fields) addTokensFromText(field, out);
      if (node.extraction?.sourceHint !== undefined) addTokensFromText(node.extraction.sourceHint, out);
      if (node.extraction?.sort?.field !== undefined) addTokensFromText(node.extraction.sort.field, out);
      if (node.filter !== undefined) collectFilterTokens(node.filter, out);
    }
  });
  for (const key of ["site", "screen", "title", "host"] as const) {
    const val = workingMemory.context[key];
    if (typeof val === "string" && val.trim().length > 0) addTokensFromText(val, out);
  }
  return out;
}

function collectGoalViewStates(goal: GoalSpec): Set<string> {
  const out = new Set<string>();
  if (extractGoalBindingString(goal, "searchQuery") !== undefined) out.add("search_results");
  if (extractGoalBindingString(goal, "filterOption") !== undefined) out.add("filtered_results");
  if (extractGoalBindingString(goal, "sortOption") !== undefined) out.add("sorted_results");
  visitGoalNodes(goal, (node) => {
    if (node.kind !== "achieve_facts") return;
    for (const { atom: { predicate, args } } of node.facts) {
      if (predicate === "view_state" && args[0]?.kind === "literal" && typeof args[0].value === "string") out.add(args[0].value);
      if (predicate === "node_attr" && args[1]?.kind === "literal" && args[1].value === "view_state" && args[2]?.kind === "literal" && typeof args[2].value === "string") {
        out.add(args[2].value);
      }
    }
  });
  return out;
}

function isAuthGateActive(inferenceState: InferenceState): boolean {
  for (const [predicate, facts] of inferenceState.derivedFactsByPredicate) {
    if ((predicate === "auth_required" || predicate.endsWith("auth_gate_active")) && facts.some((f) => f.truth === "true")) return true;
    if (predicate === "view_state" && facts.some((f) => f.truth === "true" && f.args[0]?.kind === "literal" && f.args[0].value === "auth_view")) return true;
  }
  return false;
}

function getViewStateTruth(wm: WorkingMemoryState, inf: InferenceState, targetState: string): "true" | "false" | "unknown" {
  for (const fact of inf.derivedFactsByPredicate.get("view_state") ?? []) {
    if (fact.args[0]?.kind === "literal" && fact.args[0].value === targetState) return fact.truth;
  }
  for (const obs of wm.observationsByPredicate.get("view_state") ?? []) {
    if (obs.args[0]?.kind === "literal" && obs.args[0].value === targetState) return obs.truth;
  }
  return "unknown";
}

function hasNodeViewStateValue(wm: WorkingMemoryState, targetValue: string): boolean {
  for (const obs of wm.observationsByPredicate.get("node_attr") ?? []) {
    if (obs.truth === "true" && obs.args[1]?.kind === "literal" && obs.args[1].value === "view_state" && obs.args[2]?.kind === "literal" && obs.args[2].value === targetValue) return true;
  }
  for (const node of wm.nodes.values()) if (node.attributes.view_state === targetValue) return true;
  return false;
}

function readRoleAndKind(node: WorkingMemoryNodeSnapshot): string[] {
  const out: string[] = [];
  for (const attr of ["role", "kind"] as const) {
    const raw = node.attributes[attr];
    if (typeof raw === "string" && raw.trim().length > 0) out.push(raw.trim().toLowerCase());
  }
  return out;
}

const nodeHasRole = (node: WorkingMemoryNodeSnapshot, roles: ReadonlySet<string>): boolean =>
  readRoleAndKind(node).some((r) => roles.has(r));

const isNodeVisible = (node: WorkingMemoryNodeSnapshot): boolean =>
  node.attributes.hidden !== true && node.attributes.disabled !== true;

function findOverlayNodeIds(wm: WorkingMemoryState): Set<string> {
  const ids = new Set<string>();
  for (const node of wm.nodes.values()) {
    if (node.attributes.hidden === true || node.attributes.closed === true || node.attributes.open === false) continue;
    if (nodeHasRole(node, OVERLAY_ROLES) || node.attributes.modal === true || node.attributes.overlay === true) ids.add(node.nodeId);
  }
  return ids;
}

function hasActiveOverlayOrDialog(wm: WorkingMemoryState, inf: InferenceState): boolean {
  for (const [predicate, facts] of inf.derivedFactsByPredicate) {
    if ((OVERLAY_PREDICATES.has(predicate) || predicate.endsWith("overlay_active")) && facts.some((f) => f.truth === "true")) return true;
    if (predicate === "view_state" && facts.some((f) => f.truth === "true" && f.args[0]?.kind === "literal" && typeof f.args[0].value === "string" && OVERLAY_VIEW_STATES.has(f.args[0].value))) return true;
  }
  for (const key of ["dialog", "overlay", "modal"] as const) {
    const val = wm.context[key]?.trim().toLowerCase();
    if (val !== undefined && val.length > 0 && val !== "false" && val !== "none") return true;
  }
  return findOverlayNodeIds(wm).size > 0;
}

function collectNodeTextValues(node: WorkingMemoryNodeSnapshot): string[] {
  const values: string[] = [];
  for (const attr of DISCLOSURE_TEXT_ATTRS) {
    const raw = node.attributes[attr];
    if (typeof raw === "string" && raw.trim().length > 0) values.push(raw.trim());
  }
  return values;
}

function nodeMatchesTokens(node: WorkingMemoryNodeSnapshot, tokens: ReadonlySet<string>): boolean {
  if (tokens.size === 0) return false;
  return collectNodeTextValues(node).some((text) => {
    const analyzed = analyzeText(text);
    return analyzed.tokens.some((tok) => tokens.has(tok)) || analyzed.lemmas.some((lem) => tokens.has(lem));
  });
}

function isInHeaderOrToolbar(node: WorkingMemoryNodeSnapshot, wm: WorkingMemoryState): boolean {
  const visited = new Set<string>();
  let current: WorkingMemoryNodeSnapshot | undefined = node;
  while (current !== undefined && !visited.has(current.nodeId)) {
    visited.add(current.nodeId);
    if (nodeHasRole(current, HEADER_OR_TOOLBAR_ROLES)) return true;
    current = current.parentId !== undefined ? wm.nodes.get(current.parentId) : undefined;
  }
  return false;
}

function isSearchInputNode(node: WorkingMemoryNodeSnapshot, wm: WorkingMemoryState): boolean {
  const roles = readRoleAndKind(node);
  if (roles.some((r) => r.includes("credential") || r.includes("secret"))) return false;
  if (roles.some((r) => SEARCH_ROLES.has(r))) return true;
  if (!roles.some((r) => TEXT_INPUT_ROLES.has(r))) return false;
  const obsList = wm.observationsByNodeId.get(node.nodeId) ?? [];
  if (obsList.some((o) => o.truth === "true" && o.predicate === "phrase_concept" && o.args[1]?.kind === "literal" && o.args[1].value === "search_input")) return true;
  const placeholder = node.attributes.placeholder;
  const texts = [...collectNodeTextValues(node), ...(typeof placeholder === "string" && placeholder.trim().length > 0 ? [placeholder.trim()] : [])];
  return texts.some((text) => analyzeText(text).tokens.some((tok) => SEARCH_CUE_WORDS.has(tok)));
}

const isTextInputNode = (node: WorkingMemoryNodeSnapshot): boolean =>
  nodeHasRole(node, TEXT_INPUT_ROLES) || node.attributes.editable === true;

function hasFocusedTextField(wm: WorkingMemoryState): boolean {
  for (const key of ["focusedRole", "focusedKind"] as const) {
    const val = wm.context[key]?.trim().toLowerCase();
    if (val !== undefined && TEXT_INPUT_ROLES.has(val)) return true;
  }
  for (const node of wm.nodes.values()) if (node.attributes.focused === true && isTextInputNode(node)) return true;
  return false;
}

function toAttributeValue(value: JsonValue): EnvironmentNodeAttributeValue | undefined {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const strings = value.filter((item): item is string => typeof item === "string");
    return strings.length === value.length ? strings : undefined;
  }
  if (value !== null && typeof value === "object") {
    const record: Record<string, string> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (typeof entry !== "string") return undefined;
      record[key] = entry;
    }
    return record;
  }
  return undefined;
}

function toAttributeMap(attributes: Readonly<Record<string, JsonValue>>): EnvironmentNodeAttributeMap {
  const result: EnvironmentNodeAttributeMap = {};
  for (const [key, value] of Object.entries(attributes)) {
    const converted = toAttributeValue(value);
    if (converted !== undefined) result[key] = converted;
  }
  return result;
}

const actionAcceptsNodeTarget = (decl: EnvironmentAction): boolean =>
  decl.offeredOn === "shown" || environmentActionNodeParams(decl).length > 0;

function isLastingActUnsafe(
  environment: Environment,
  actionName: string,
  targetNode: WorkingMemoryNodeSnapshot | undefined
): boolean {
  if (environment.lastingAct === undefined) return false;
  const call: EnvironmentActionCall = {
    action: actionName,
    params: {},
    nodes: targetNode !== undefined ? { target: toAttributeMap(targetNode.attributes) } : {}
  };
  try {
    return environment.lastingAct(call) !== undefined;
  } catch {
    return true;
  }
}

function checkEnvironmentActionSafety(params: {
  readonly environment: Environment;
  readonly knowledgeBase: CompiledKnowledgeBase | undefined;
  readonly actionName: string;
  readonly baseSafety: ActionSafetyLevel;
  readonly payload: JsonObject;
  readonly targetNode?: WorkingMemoryNodeSnapshot;
}): ActionSafetyLevel | undefined {
  const { environment, knowledgeBase, actionName, baseSafety, payload, targetNode } = params;
  if (!Object.hasOwn(environment.actions, actionName)) return undefined;
  const decl = environment.actions[actionName];
  if (decl === undefined || decl.explorable === false || decl.lasting !== undefined || decl.consequences !== undefined) return undefined;
  if (!decl.params.safeParse(payload).success) return undefined;
  if (isLastingActUnsafe(environment, actionName, targetNode)) return undefined;
  const effective = resolveEffectiveSafety(baseSafety, actionName, environment, knowledgeBase);
  return effective === "lasting" ? undefined : effective;
}

function hasBlockedRoleOrText(node: WorkingMemoryNodeSnapshot): boolean {
  if (readRoleAndKind(node).some((raw) => raw.includes("credential") || raw.includes("secret"))) return true;
  return collectNodeTextValues(node).some((text) => BLOCKED_DISCLOSURE_PATTERN.test(text));
}

function hasTruthyPopupCue(value: JsonValue | undefined): boolean {
  if (value === true) return true;
  if (typeof value !== "string") return false;
  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 && normalized !== "false" && normalized !== "none";
}

function classifyDisclosureNode(node: WorkingMemoryNodeSnapshot, prefersFilter: boolean, goalMatchesNode: boolean): number | undefined {
  if (!isNodeVisible(node) || node.attributes.expanded === true || node.attributes.closed === false || node.attributes.open === true) return undefined;
  if (hasBlockedRoleOrText(node)) return undefined;
  const isSummaryToggle = node.attributes.kind === "summary" || node.attributes.role === "summary";
  const isExplicitlyCollapsed = node.attributes.closed === true || node.attributes.expanded === false || isSummaryToggle || hasTruthyPopupCue(node.attributes.haspopup);
  const isButtonLike = node.attributes.kind === "button" || node.attributes.role === "button";
  let matchesDisclosureLabel = false;
  let matchesFilterCue = false;
  for (const text of collectNodeTextValues(node)) {
    const analyzed = analyzeText(text);
    if (DISCLOSURE_LABEL_PHRASES.has(analyzed.normalized)) matchesDisclosureLabel = true;
    if (analyzed.tokens.some((token) => FILTER_CUE_WORDS.has(token))) matchesFilterCue = true;
  }
  if (!isExplicitlyCollapsed && !(isButtonLike && matchesDisclosureLabel)) return undefined;
  let score = isExplicitlyCollapsed ? EXPLICIT_DISCLOSURE_SCORE : LABEL_ONLY_DISCLOSURE_SCORE;
  if (matchesDisclosureLabel) score += LABEL_ONLY_DISCLOSURE_SCORE;
  if (goalMatchesNode) score += LABEL_ONLY_DISCLOSURE_SCORE;
  if (prefersFilter && matchesFilterCue) score += GOAL_MATCH_DISCLOSURE_SCORE;
  if (!prefersFilter && matchesDisclosureLabel && !matchesFilterCue) score += GOAL_MATCH_DISCLOSURE_SCORE;
  return score;
}

/**
 * Selects a safe read-only/reversible keyboard probe when `environment.actions` declares `keypress`
 * and no auth gate is active: `Escape` (overlay active), `Enter` (search input holds `searchQuery`
 * and `search_results` is unknown), or `/` (`searchQuery` bound, no search field, none focused).
 */
export function selectKeyboardProbeCandidate(input: {
  readonly environment: Environment;
  readonly workingMemory: WorkingMemoryState;
  readonly inferenceState: InferenceState;
  readonly goal: GoalSpec;
  readonly triedProbeKeys: ReadonlySet<string>;
  readonly allowSearchShortcut?: boolean;
}): SafeProbeCandidate | undefined {
  if (!Object.hasOwn(input.environment.actions, "keypress") || isAuthGateActive(input.inferenceState)) return undefined;
  const decl = input.environment.actions.keypress;
  if (decl === undefined) return undefined;
  const baseSafety: ActionSafetyLevel = decl.returns === "data" ? "read_only" : "reversible";
  const nodeParamKey = environmentActionNodeParams(decl)[0] ?? "target";
  const tryKeypress = (params: JsonObject, targetNode: WorkingMemoryNodeSnapshot | undefined, rationale: string): SafeProbeCandidate | undefined => {
    const payload: JsonObject = targetNode !== undefined ? { ...params, [nodeParamKey]: targetNode.nodeId } : params;
    const safety = checkEnvironmentActionSafety({
      environment: input.environment, knowledgeBase: input.inferenceState.kb,
      actionName: "keypress", baseSafety, payload, ...(targetNode !== undefined ? { targetNode } : {})
    });
    const probeKey = buildSafeProbeKey(input.workingMemory.stateSignature, "keypress", targetNode?.nodeId, params);
    if (safety === undefined || input.triedProbeKeys.has(probeKey)) return undefined;
    return {
      action: "keypress", ...(targetNode !== undefined ? { targetNodeId: targetNode.nodeId } : {}),
      params, safety, actionKey: buildActionKey("keypress", targetNode?.nodeId, params), probeKey, rationale
    };
  };

  if (hasActiveOverlayOrDialog(input.workingMemory, input.inferenceState)) {
    const esc = tryKeypress({ key: "Escape" }, undefined, "Safe keyboard probe pressing Escape to dismiss an active overlay or dialog.");
    if (esc !== undefined) return esc;
  }
  const searchQuery = extractGoalBindingString(input.goal, "searchQuery");
  if (searchQuery === undefined) return undefined;
  const normalizedQuery = searchQuery.toLowerCase();
  const searchFields = [...input.workingMemory.nodes.values()]
    .sort((left, right) => compareCodeUnits(left.nodeId, right.nodeId))
    .filter((node) => isNodeVisible(node) && isSearchInputNode(node, input.workingMemory));
  if (searchFields.length > 0 && getViewStateTruth(input.workingMemory, input.inferenceState, "search_results") === "unknown") {
    for (const field of searchFields) {
      if (hasBlockedRoleOrText(field) || (decl.offeredOn !== "shown" && !field.actions.includes("keypress"))) continue;
      const fieldValue = typeof field.attributes.value === "string" ? field.attributes.value.trim().toLowerCase() : "";
      if (fieldValue !== normalizedQuery) continue;
      const enter = tryKeypress({ key: "Enter" }, field, `Safe keyboard probe pressing Enter on search input "${field.nodeId}" holding searchQuery.`);
      if (enter !== undefined) return enter;
    }
  }
  if (input.allowSearchShortcut !== false && searchFields.length === 0 && !hasFocusedTextField(input.workingMemory)) {
    return tryKeypress({ key: "/" }, undefined, 'Safe keyboard probe pressing "/" to reveal a search input while no text field is focused.');
  }
  return undefined;
}

/**
 * Selects a safe read-only collapsed disclosure toggle to open when a navigation, section,
 * query, filter, extract_data, sequence, or for_each goal hits a `knowledge_gap`.
 */
export function selectDisclosureProbeCandidate(input: {
  readonly environment: Environment;
  readonly workingMemory: WorkingMemoryState;
  readonly inferenceState: InferenceState;
  readonly goal: GoalSpec;
  readonly triedProbeKeys: ReadonlySet<string>;
  readonly previousDisclosureNodeId?: string | undefined;
}): SafeProbeCandidate | undefined {
  const strictBinding = hasGoalDisclosureBinding(input.goal);
  const relaxedMode = !strictBinding && goalAllowsRelaxedDisclosureProbe(input.goal);
  if ((!strictBinding && !relaxedMode) || isAuthGateActive(input.inferenceState)) return undefined;
  const prefersFilter = extractGoalBindingString(input.goal, "filterOption") !== undefined;
  const goalOrSiteTokens = collectGoalOrSiteTokens(input.goal, input.workingMemory);
  const candidates: Array<{ readonly score: number; readonly candidate: SafeProbeCandidate }> = [];
  const sortedNodes = [...input.workingMemory.nodes.values()].sort((a, b) => compareCodeUnits(a.nodeId, b.nodeId));
  for (const node of sortedNodes) {
    if (node.nodeId === input.previousDisclosureNodeId) continue;
    const goalMatchesNode = nodeMatchesTokens(node, goalOrSiteTokens);
    if (relaxedMode && !goalMatchesNode && !isInHeaderOrToolbar(node, input.workingMemory)) continue;
    const score = classifyDisclosureNode(node, prefersFilter, goalMatchesNode);
    if (score === undefined) continue;
    for (const actionName of [...node.actions].sort(compareCodeUnits)) {
      const decl = Object.hasOwn(input.environment.actions, actionName) ? input.environment.actions[actionName] : undefined;
      if (!DISCLOSURE_TRIGGER_ACTIONS.has(actionName) || decl === undefined || !actionAcceptsNodeTarget(decl)) continue;
      if (checkEnvironmentActionSafety({ environment: input.environment, knowledgeBase: input.inferenceState.kb, actionName, baseSafety: "read_only", payload: { target: node.nodeId }, targetNode: node }) !== "read_only") continue;
      const probeKey = buildSafeProbeKey(input.workingMemory.stateSignature, actionName, node.nodeId, EMPTY_PARAMS);
      if (input.triedProbeKeys.has(probeKey)) continue;
      candidates.push({
        score,
        candidate: {
          action: actionName, targetNodeId: node.nodeId, params: EMPTY_PARAMS, safety: "read_only",
          actionKey: buildActionKey(actionName, node.nodeId, EMPTY_PARAMS), probeKey,
          rationale: `Safe read-only disclosure probe on collapsed toggle "${node.nodeId}" via "${actionName}" (score=${String(score)}).`
        }
      });
    }
  }
  candidates.sort((a, b) => a.score !== b.score ? b.score - a.score : compareCodeUnits(a.candidate.action, b.candidate.action) || compareCodeUnits(a.candidate.targetNodeId ?? "", b.candidate.targetNodeId ?? ""));
  return candidates[0]?.candidate;
}

function multisetGrew(before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>): boolean {
  for (const [key, count] of after) if (count > (before.get(key) ?? 0)) return true;
  return false;
}

function countMatchingNodes(wm: WorkingMemoryState, predicate: (node: WorkingMemoryNodeSnapshot) => boolean): Map<string, number> {
  const counts = new Map<string, number>();
  for (const node of wm.nodes.values()) {
    if (!isNodeVisible(node) || !predicate(node)) continue;
    const role = typeof node.attributes.role === "string" ? node.attributes.role.trim().toLowerCase() : "";
    const kind = typeof node.attributes.kind === "string" ? node.attributes.kind.trim().toLowerCase() : "";
    const label = typeof node.attributes.label === "string" ? node.attributes.label.trim().toLowerCase() : "";
    const sig = `${role}\u0000${kind}\u0000${label}`;
    counts.set(sig, (counts.get(sig) ?? 0) + 1);
  }
  return counts;
}

function countTotalNodes(wm: WorkingMemoryState, predicate: (node: WorkingMemoryNodeSnapshot) => boolean): number {
  let total = 0;
  for (const node of wm.nodes.values()) if (isNodeVisible(node) && predicate(node)) total += 1;
  return total;
}

/**
 * Evaluates semantic progress after an exploratory safe probe without relying on raw
 * `stateSignature` noise, and flags unrelated popovers/modals or zero-progress URL changes.
 */
export function detectExploratoryProbeProgress(input: {
  readonly beforeMemory: WorkingMemoryState;
  readonly afterMemory: WorkingMemoryState;
  readonly beforeInference: InferenceState;
  readonly afterInference: InferenceState;
  readonly goal: GoalSpec;
  readonly probeAction: string;
  readonly probeParams: Readonly<Record<string, JsonValue>>;
  readonly isDisclosureProbe: boolean;
}): ExploratoryProgressAssessment {
  const { beforeMemory, afterMemory, beforeInference, afterInference, goal } = input;
  const reasons: string[] = [];
  const goalTokens = collectGoalOrSiteTokens(goal, beforeMemory);
  const beforeUrl = beforeMemory.context.url?.trim() || undefined;
  const afterUrl = afterMemory.context.url?.trim() || undefined;
  const urlChanged = beforeUrl !== undefined && afterUrl !== undefined && beforeUrl !== afterUrl;

  const beforeFields = countMatchingNodes(beforeMemory, (n) => isSearchInputNode(n, beforeMemory) || isTextInputNode(n));
  const afterFields = countMatchingNodes(afterMemory, (n) => isSearchInputNode(n, afterMemory) || isTextInputNode(n));
  const focusedByShortcut = input.probeAction === "keypress" && input.probeParams.key === "/" && !hasFocusedTextField(beforeMemory) && hasFocusedTextField(afterMemory);
  if (multisetGrew(beforeFields, afterFields) || focusedByShortcut) reasons.push("new_search_or_text_field");

  for (const stateName of collectGoalViewStates(goal)) {
    const wasActive = getViewStateTruth(beforeMemory, beforeInference, stateName) === "true" || hasNodeViewStateValue(beforeMemory, stateName);
    const isActive = getViewStateTruth(afterMemory, afterInference, stateName) === "true" || hasNodeViewStateValue(afterMemory, stateName);
    if (!wasActive && isActive) {
      reasons.push("goal_view_state_advanced");
      break;
    }
  }
  if (hasActiveOverlayOrDialog(beforeMemory, beforeInference) && !hasActiveOverlayOrDialog(afterMemory, afterInference)) {
    reasons.push("overlay_cleared");
  }

  const beforeOverlayIds = findOverlayNodeIds(beforeMemory);
  const newOverlays = [...findOverlayNodeIds(afterMemory)].filter((id) => !beforeOverlayIds.has(id)).map((id) => afterMemory.nodes.get(id)).filter((n): n is WorkingMemoryNodeSnapshot => n !== undefined);
  let openedUnrelatedOverlay = false;
  if (newOverlays.length > 0) {
    const isBlocked = newOverlays.some(hasBlockedRoleOrText);
    const anyRelevant = newOverlays.some((ov) => !hasBlockedRoleOrText(ov) && (nodeMatchesTokens(ov, goalTokens) || ov.childIds.some((cid) => {
      const child = afterMemory.nodes.get(cid);
      return child !== undefined && !hasBlockedRoleOrText(child) && nodeMatchesTokens(child, goalTokens);
    })));
    if (isBlocked || (!anyRelevant && !reasons.includes("new_search_or_text_field") && !reasons.includes("goal_view_state_advanced"))) openedUnrelatedOverlay = true;
    else reasons.push("new_listbox_menu_dialog_opened");
  } else if (multisetGrew(countMatchingNodes(beforeMemory, (n) => nodeHasRole(n, POPUP_CONTAINER_ROLES)), countMatchingNodes(afterMemory, (n) => nodeHasRole(n, POPUP_CONTAINER_ROLES)))) {
    reasons.push("new_listbox_menu_dialog_opened");
  }

  const beforeRows = countTotalNodes(beforeMemory, (n) => nodeHasRole(n, REPEATING_ROW_ROLES));
  const afterRows = countTotalNodes(afterMemory, (n) => nodeHasRole(n, REPEATING_ROW_ROLES));
  const beforeLists = countTotalNodes(beforeMemory, (n) => nodeHasRole(n, LIST_CONTAINER_ROLES) && n.childIds.length >= 2);
  const afterLists = countTotalNodes(afterMemory, (n) => nodeHasRole(n, LIST_CONTAINER_ROLES) && n.childIds.length >= 2);
  if (afterRows >= beforeRows + 2 || afterLists > beforeLists) reasons.push("new_repeating_list_or_rows");

  if (goalTokens.size > 0 && !openedUnrelatedOverlay) {
    const isGoalInteractive = (n: WorkingMemoryNodeSnapshot) => nodeHasRole(n, INTERACTIVE_ROLES) && !hasBlockedRoleOrText(n) && nodeMatchesTokens(n, goalTokens);
    if (multisetGrew(countMatchingNodes(beforeMemory, isGoalInteractive), countMatchingNodes(afterMemory, isGoalInteractive))) reasons.push("goal_matching_node_appeared");
  }
  return { progressed: reasons.length > 0, reasons, openedUnrelatedOverlay, urlChanged };
}

/**
 * Evaluates a successful safe probe's semantic progress and runs at most one reversible
 * rollback (`Escape` for an unrelated popover/modal, or `back` for a zero-progress URL change).
 */
export async function evaluateAndMaybeRollbackProbe(input: {
  readonly environment: Environment;
  readonly kb: CompiledKnowledgeBase;
  readonly skipInference: boolean;
  readonly beforeMemory: WorkingMemoryState;
  readonly afterMemory: WorkingMemoryState;
  readonly afterView: EnvironmentView;
  readonly afterObservedAtMs: number;
  readonly beforeInference: InferenceState;
  readonly goal: GoalSpec;
  readonly rootInputBindings?: Readonly<Record<string, JsonValue>>;
  readonly probeAction: string;
  readonly probeParams: Readonly<Record<string, JsonValue>>;
  readonly isDisclosureProbe: boolean;
  readonly dispatch: SymbolicActionDispatchPort;
  readonly getView: () => Promise<EnvironmentView> | EnvironmentView;
  readonly ingestView: (view: EnvironmentView, previous: WorkingMemoryState, observedAtMs: number) => WorkingMemoryState;
  readonly nextObservedAtMs: () => number;
}): Promise<{
  readonly progress: ExploratoryProgressAssessment;
  readonly rolledBack: boolean;
  readonly effectiveView: EnvironmentView;
  readonly effectiveMemory: WorkingMemoryState;
  readonly effectiveObservedAtMs: number;
}> {
  const afterInference: InferenceState = input.skipInference
    ? input.beforeInference
    : runStratifiedInference({
        kb: input.kb,
        workingMemory: input.afterMemory,
        ...(input.rootInputBindings !== undefined ? { inputBindings: input.rootInputBindings } : {})
      });
  const progress = detectExploratoryProbeProgress({
    beforeMemory: input.beforeMemory, afterMemory: input.afterMemory,
    beforeInference: input.beforeInference, afterInference,
    goal: input.goal, probeAction: input.probeAction, probeParams: input.probeParams, isDisclosureProbe: input.isDisclosureProbe
  });
  const keepAfter = { progress, rolledBack: false, effectiveView: input.afterView, effectiveMemory: input.afterMemory, effectiveObservedAtMs: input.afterObservedAtMs };
  if (progress.progressed || isAuthGateActive(afterInference)) return keepAfter;

  let rollbackSpec: { readonly action: string; readonly params: JsonObject; readonly safety: ActionSafetyLevel } | undefined;
  if (progress.openedUnrelatedOverlay) {
    const escParams: JsonObject = { key: "Escape" };
    const escSafety = checkEnvironmentActionSafety({ environment: input.environment, knowledgeBase: input.kb, actionName: "keypress", baseSafety: "reversible", payload: escParams });
    if (escSafety !== undefined) rollbackSpec = { action: "keypress", params: escParams, safety: escSafety };
  } else if (progress.urlChanged) {
    const backSafety = checkEnvironmentActionSafety({ environment: input.environment, knowledgeBase: input.kb, actionName: "back", baseSafety: "reversible", payload: {} });
    if (backSafety !== undefined) rollbackSpec = { action: "back", params: {}, safety: backSafety };
  }
  if (rollbackSpec === undefined) return keepAfter;

  const rollbackResult = await input.dispatch(rollbackSpec);
  const rbView = environmentViewWithoutSecrets(rollbackResult.view !== undefined ? rollbackResult.view : await input.getView());
  const rbAtMs = input.nextObservedAtMs();
  const rbMemory = input.ingestView(rbView, input.afterMemory, rbAtMs);
  return { progress, rolledBack: rollbackResult.ok, effectiveView: rbView, effectiveMemory: rbMemory, effectiveObservedAtMs: rbAtMs };
}

function toSafeProbeResolution(candidate: SafeProbeCandidate): KnowledgeGapResolution {
  return {
    status: "resolved", source: "safe_probe", action: candidate.action,
    ...(candidate.targetNodeId !== undefined ? { targetNodeId: candidate.targetNodeId } : {}),
    params: candidate.params, safety: candidate.safety, actionKey: candidate.actionKey,
    probeKey: candidate.probeKey, rationale: candidate.rationale
  };
}

/**
 * Resolves a knowledge gap while preserving escalation order:
 * 1. Offline recording lookup, 2. High-priority keyboard probes (`Escape`, `Enter`),
 * 3. Safe collapsed disclosure probe, 4. Safe `/` search shortcut, 5. `resolveKnowledgeGap`.
 */
export async function resolveGapWithDisclosureProbe(input: {
  readonly gap: KnowledgeGap;
  readonly environment: Environment;
  readonly workingMemory: WorkingMemoryState;
  readonly inferenceState: InferenceState;
  readonly goal: GoalSpec;
  readonly recordings?: readonly SymbolicFluxNodeTraceRecording[] | undefined;
  readonly triedProbeKeys: ReadonlySet<string>;
  readonly previousDisclosureNodeId?: string | undefined;
  readonly teacherOnGap: FluxNodeTeacherOnGapMode;
  readonly teacherPort?: KnowledgeGapTeacherPort | undefined;
  readonly proofTree: ContrastiveProofTree;
  readonly consecutiveNoProgressProbes: number;
}): Promise<{
  readonly resolution: KnowledgeGapResolution;
  readonly isDisclosureProbe: boolean;
  readonly probeKind?: "disclosure" | "keyboard" | "passive";
}> {
  if (input.recordings !== undefined && input.recordings.length > 0) {
    const matched = findActionInRecordings({ gap: input.gap, workingMemory: input.workingMemory, recordings: input.recordings, environment: input.environment, knowledgeBase: input.inferenceState.kb });
    if (matched !== undefined) {
      return {
        isDisclosureProbe: false,
        resolution: {
          status: "resolved", source: "offline_recording", action: matched.action,
          ...(matched.targetNodeId !== undefined ? { targetNodeId: matched.targetNodeId } : {}),
          params: matched.params, safety: matched.safety, actionKey: matched.actionKey,
          recordingStepIndex: matched.recordingStepIndex, matchKind: matched.matchKind, rationale: matched.rationale
        }
      };
    }
  }
  if (input.consecutiveNoProgressProbes < DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES) {
    const highPriorityKey = selectKeyboardProbeCandidate({ environment: input.environment, workingMemory: input.workingMemory, inferenceState: input.inferenceState, goal: input.goal, triedProbeKeys: input.triedProbeKeys, allowSearchShortcut: false });
    if (highPriorityKey !== undefined) return { isDisclosureProbe: false, probeKind: "keyboard", resolution: toSafeProbeResolution(highPriorityKey) };
    const disclosure = selectDisclosureProbeCandidate({ environment: input.environment, workingMemory: input.workingMemory, inferenceState: input.inferenceState, goal: input.goal, triedProbeKeys: input.triedProbeKeys, previousDisclosureNodeId: input.previousDisclosureNodeId });
    if (disclosure !== undefined) return { isDisclosureProbe: true, probeKind: "disclosure", resolution: toSafeProbeResolution(disclosure) };
    const shortcutKey = selectKeyboardProbeCandidate({ environment: input.environment, workingMemory: input.workingMemory, inferenceState: input.inferenceState, goal: input.goal, triedProbeKeys: input.triedProbeKeys, allowSearchShortcut: true });
    if (shortcutKey !== undefined) return { isDisclosureProbe: false, probeKind: "keyboard", resolution: toSafeProbeResolution(shortcutKey) };
  }
  const resolution = await resolveKnowledgeGap({
    gap: input.gap, environment: input.environment, workingMemory: input.workingMemory, inferenceState: input.inferenceState, goal: input.goal,
    ...(input.recordings !== undefined ? { recordings: input.recordings } : {}),
    triedProbeKeys: input.triedProbeKeys, teacherOnGap: input.teacherOnGap,
    ...(input.teacherPort !== undefined ? { teacherPort: input.teacherPort } : {}),
    proofTree: input.proofTree, consecutiveNoProgressProbes: input.consecutiveNoProgressProbes,
    maxConsecutiveNoProgressProbes: DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES
  });
  return { resolution, isDisclosureProbe: false, ...(resolution.status === "resolved" && resolution.source === "safe_probe" ? { probeKind: "passive" as const } : {}) };
}

/** Builds a trace-compatible exploratory progress sample when a safe probe advances goal state. */
export function buildExploratoryProgressSample(input: {
  readonly stepIndex: number;
  readonly beforeView: EnvironmentView;
  readonly afterView: EnvironmentView;
  readonly beforeStateSignature: string;
  readonly afterStateSignature: string;
  readonly diff: ViewStateDiff;
  readonly action: ExploratoryProgressSample["action"];
  readonly dispatchData?: JsonValue;
  readonly proofTree: ContrastiveProofTree;
  readonly recordedAtMs: number;
  readonly progressReasons: readonly string[];
  readonly inputBindings?: Readonly<Record<string, JsonValue>>;
  readonly probeKind: "disclosure" | "keyboard" | "passive";
}): ExploratoryProgressSample {
  return {
    stepIndex: input.stepIndex, beforeView: input.beforeView, afterView: input.afterView,
    beforeStateSignature: input.beforeStateSignature, afterStateSignature: input.afterStateSignature,
    diff: input.diff, action: input.action,
    dispatchResult: { ok: true, ...(input.dispatchData !== undefined ? { data: input.dispatchData } : {}) },
    proofTree: input.proofTree, recordedAtMs: input.recordedAtMs,
    progressReasons: input.progressReasons, probeKind: input.probeKind,
    ...(input.inputBindings !== undefined ? { inputBindings: input.inputBindings } : {})
  };
}
