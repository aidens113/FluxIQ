import type { ActionSafetyLevel, GoalFilterExpr, GoalSpec } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { environmentActionNodeParams } from "@fluxiq/contracts/environment-nodes";
import type {
  Environment,
  EnvironmentAction,
  EnvironmentActionCall,
  EnvironmentNodeAttributeMap,
  EnvironmentNodeAttributeValue
} from "@fluxiq/contracts/environment-nodes";
import { analyzeText } from "../grounding/index.ts";
import type { InferenceState } from "../inference/index.ts";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import { buildActionKey, resolveEffectiveSafety } from "../planner/index.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "../working-memory/index.ts";
import type { SafeProbeCandidate, SelectSafeProbeInput } from "./types.ts";

const EMPTY_PARAMS: Readonly<Record<string, JsonValue>> = Object.freeze({});

/** Default bound on consecutive no-progress safe probes before escalating past safe probing. */
export const DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES = 5;

/** Optional goal and inference context enabling goal-guided safe probe ranking. */
export type GoalGuidedSafeProbeInput = SelectSafeProbeInput & {
  readonly goal?: GoalSpec;
  readonly inferenceState?: InferenceState;
};

const STOP_WORDS = new Set<string>([
  "a", "an", "the", "of", "to", "in", "for", "and", "or", "by", "on",
  "is", "at", "as", "be", "with", "from", "into", "that", "this", "all"
]);

const PREFERRED_CONTROL_CONCEPTS = new Set<string>([
  "nav_section",
  "search_input",
  "sort_control",
  "next_batch",
  "previous_batch",
  "grid_container",
  "record_row",
  "detail_target",
  "open_item",
  "search"
]);

const DATA_CONTAINER_ROLES = new Set<string>([
  "list",
  "grid",
  "datagrid",
  "table",
  "rowgroup",
  "feed",
  "results"
]);

const CHROME_CONTAINER_ROLES = new Set<string>([
  "nav",
  "navigation",
  "menu",
  "menubar",
  "toolbar",
  "footer",
  "contentinfo",
  "banner",
  "header",
  "complementary",
  "aside",
  "breadcrumb"
]);

const INTERACTIVE_CONTROL_ROLES = new Set<string>([
  "control",
  "button",
  "link",
  "tab",
  "menuitem",
  "option",
  "field",
  "input",
  "search",
  "searchbox",
  "textbox",
  "combobox",
  "listbox",
  "select",
  "checkbox",
  "radio",
  "switch",
  "nav",
  "navigation",
  "item",
  "record",
  "row"
]);

const PASSIVE_CONTENT_ROLES = new Set<string>([
  "paragraph",
  "text",
  "static",
  "description",
  "caption",
  "footer",
  "contentinfo",
  "banner",
  "separator",
  "spacer",
  "image",
  "img",
  "icon",
  "blockquote",
  "code",
  "pre",
  "emphasis",
  "strong",
  "span",
  "note",
  "presentation",
  "none",
  "document",
  "heading"
]);

const PASSIVE_PROBE_ACTIONS = new Set<string>([
  "read",
  "hover",
  "focus",
  "inspect"
]);

const CHROME_LABEL_TOKENS = new Set<string>([
  "sponsor",
  "sponsors",
  "footer",
  "breadcrumb",
  "navigation",
  "sidebar",
  "cookie",
  "cookies",
  "related"
]);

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

function hasAnyRoleToken(tokens: ReadonlySet<string>, target: ReadonlySet<string>): boolean {
  for (const token of tokens) {
    if (target.has(token)) return true;
  }
  return false;
}

function countNodeSizeSignal(node: WorkingMemoryNodeSnapshot): number {
  for (const key of ["rowCount", "row_count", "itemCount", "item_count", "count", "length"] as const) {
    const value = node.attributes[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
      return Math.max(value, node.childIds.length);
    }
  }
  return node.childIds.length;
}

function nodeHasChromeLabel(node: WorkingMemoryNodeSnapshot): boolean {
  for (const key of ["label", "title", "name", "heading"] as const) {
    const raw = node.attributes[key];
    if (typeof raw !== "string" || raw.trim().length === 0) continue;
    const analyzed = analyzeText(raw);
    for (const tok of analyzed.tokens) {
      if (CHROME_LABEL_TOKENS.has(tok)) return true;
    }
  }
  return false;
}

function actionAcceptsNodeTarget(decl: EnvironmentAction): boolean {
  return decl.offeredOn === "shown" || environmentActionNodeParams(decl).length > 0;
}

function toAttributeValue(value: JsonValue): EnvironmentNodeAttributeValue | undefined {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    const strings = value.filter((item): item is string => typeof item === "string");
    return strings.length === value.length ? strings : undefined;
  }
  if (value !== null && typeof value === "object") {
    const record: Record<string, string> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (typeof entry !== "string") {
        return undefined;
      }
      record[key] = entry;
    }
    return record;
  }
  return undefined;
}

function toAttributeMap(
  attributes: Readonly<Record<string, JsonValue>>
): EnvironmentNodeAttributeMap {
  const result: EnvironmentNodeAttributeMap = {};
  for (const [key, value] of Object.entries(attributes)) {
    const converted = toAttributeValue(value);
    if (converted !== undefined) {
      result[key] = converted;
    }
  }
  return result;
}

function buildProbeActionCall(
  actionName: string,
  targetNode: WorkingMemoryNodeSnapshot | undefined,
  params: JsonObject
): EnvironmentActionCall {
  const nodes: Record<string, EnvironmentNodeAttributeMap> = {};
  if (targetNode !== undefined) {
    nodes.target = toAttributeMap(targetNode.attributes);
  }
  return {
    action: actionName,
    params,
    nodes
  };
}

/** Builds a canonical deduplication key for a safe probe attempt at a given state signature. */
export function buildSafeProbeKey(
  stateSignature: string,
  action: string,
  targetNodeId: string | undefined,
  params: Readonly<Record<string, JsonValue>> = EMPTY_PARAMS
): string {
  return `${stateSignature}::${buildActionKey(action, targetNodeId, params)}`;
}

/**
 * Fail-closed check verifying an environment action call is safe to probe automatically.
 * Returns `true` ONLY when:
 * 1. Action is declared on `environment.actions`,
 * 2. `explorable === true`,
 * 3. `lasting === undefined`,
 * 4. `consequences === undefined`,
 * 5. `environment.lastingAct` does not flag the call (and does not throw),
 * 6. A node-targeted action always carries a target node (never emitted with `{}`), and
 * 7. Action params validate without unprovided free-form arguments.
 */
export function isSafeExplorableCall(params: {
  readonly environment: Environment;
  readonly actionName: string;
  readonly targetNode?: WorkingMemoryNodeSnapshot;
}): boolean {
  const { environment, actionName, targetNode } = params;
  if (!Object.hasOwn(environment.actions, actionName)) {
    return false;
  }
  const decl = environment.actions[actionName];
  if (decl === undefined) {
    return false;
  }
  if (decl.explorable !== true) {
    return false;
  }
  if (decl.lasting !== undefined) {
    return false;
  }
  if (decl.consequences !== undefined) {
    return false;
  }
  if (targetNode === undefined && actionAcceptsNodeTarget(decl)) {
    return false;
  }

  const probePayload: JsonObject =
    targetNode !== undefined ? { target: targetNode.nodeId } : {};
  if (!decl.params.safeParse(probePayload).success) {
    return false;
  }

  if (environment.lastingAct !== undefined) {
    try {
      const dynamicLasting = environment.lastingAct(
        buildProbeActionCall(actionName, targetNode, {})
      );
      if (dynamicLasting !== undefined) {
        return false;
      }
    } catch {
      return false;
    }
  }

  return true;
}

type GoalProbeSignals = {
  readonly phrases: ReadonlySet<string>;
  readonly tokens: ReadonlySet<string>;
  readonly concepts: ReadonlySet<string>;
  prefersExtraction: boolean;
  prefersDrillDown: boolean;
};

function addTextSignals(text: string, signals: { phrases: Set<string>; tokens: Set<string> }): void {
  const analyzed = analyzeText(text);
  if (analyzed.normalized.length >= 2) {
    signals.phrases.add(analyzed.normalized);
  }
  for (const token of analyzed.tokens) {
    if (token.length > 1 && !STOP_WORDS.has(token)) {
      signals.tokens.add(token);
    }
  }
  for (const lemma of analyzed.lemmas) {
    if (lemma.length > 1 && !STOP_WORDS.has(lemma)) {
      signals.tokens.add(lemma);
    }
  }
}

function collectFilterSignals(
  expr: GoalFilterExpr,
  signals: { phrases: Set<string>; tokens: Set<string>; concepts: Set<string> }
): void {
  if (expr.kind === "and" || expr.kind === "or") {
    for (const child of expr.exprs) {
      collectFilterSignals(child, signals);
    }
    return;
  }
  if (expr.kind === "not") {
    collectFilterSignals(expr.expr, signals);
    return;
  }
  addTextSignals(expr.field, signals);
  for (const targetField of expr.targetFields ?? []) {
    addTextSignals(targetField, signals);
  }
  if (expr.value.kind === "literal" && typeof expr.value.value === "string") {
    addTextSignals(expr.value.value, signals);
    if (expr.operator === "matches_concept") {
      signals.concepts.add(expr.value.value.toLowerCase());
    }
  }
}

function collectGoalSignalsRecursive(
  goal: GoalSpec,
  signals: {
    phrases: Set<string>;
    tokens: Set<string>;
    concepts: Set<string>;
    prefersExtraction: boolean;
    prefersDrillDown: boolean;
  }
): void {
  for (const [key, value] of Object.entries(goal.inputBindings ?? {})) {
    addTextSignals(key, signals);
    if (typeof value === "string") {
      addTextSignals(value, signals);
    }
  }
  for (const constraint of goal.constraints ?? []) {
    addTextSignals(constraint.field, signals);
    for (const targetField of constraint.targetFields ?? []) {
      addTextSignals(targetField, signals);
    }
    if (constraint.value.kind === "literal" && typeof constraint.value.value === "string") {
      addTextSignals(constraint.value.value, signals);
      if (constraint.operator === "matches_concept") {
        signals.concepts.add(constraint.value.value.toLowerCase());
      }
    }
  }
  if (goal.select?.orderBy !== undefined) {
    addTextSignals(goal.select.orderBy, signals);
  }
  if (goal.kind === "achieve_facts") {
    for (const clause of goal.facts) {
      addTextSignals(clause.atom.predicate, signals);
      for (const arg of clause.atom.args) {
        if (arg.kind === "literal" && typeof arg.value === "string") {
          addTextSignals(arg.value, signals);
          signals.concepts.add(arg.value.toLowerCase());
        }
      }
    }
    return;
  }
  if (goal.kind === "extract_data") {
    signals.prefersExtraction = true;
    for (const field of goal.fields) {
      addTextSignals(field, signals);
    }
    if (goal.extraction?.sourceHint !== undefined) {
      addTextSignals(goal.extraction.sourceHint, signals);
    }
    if (goal.extraction?.sort?.field !== undefined) {
      addTextSignals(goal.extraction.sort.field, signals);
    }
    if (goal.filter !== undefined) {
      collectFilterSignals(goal.filter, signals);
    }
    if (goal.fromPattern !== undefined) {
      addTextSignals(goal.fromPattern.predicate, signals);
    }
    return;
  }
  if (goal.kind === "sequence") {
    for (const step of goal.steps) {
      collectGoalSignalsRecursive(step, signals);
    }
    return;
  }
  if (goal.kind === "any_of") {
    for (const alt of goal.alternatives) {
      collectGoalSignalsRecursive(alt, signals);
    }
    return;
  }
  signals.prefersExtraction = true;
  signals.prefersDrillDown = true;
  collectGoalSignalsRecursive(goal.source, signals);
  collectGoalSignalsRecursive(goal.itemGoal, signals);
}

function extractGoalProbeSignals(goal: GoalSpec | undefined): GoalProbeSignals {
  const signals = {
    phrases: new Set<string>(),
    tokens: new Set<string>(),
    concepts: new Set<string>(),
    prefersExtraction: false,
    prefersDrillDown: false
  };
  if (goal !== undefined) {
    collectGoalSignalsRecursive(goal, signals);
  }
  return signals;
}

function scoreNodeForProbe(params: {
  readonly node: WorkingMemoryNodeSnapshot;
  readonly actionName: string;
  readonly workingMemory: WorkingMemoryState;
  readonly goalSignals: GoalProbeSignals;
  readonly roleTokens: ReadonlySet<string>;
  readonly isDataContainer: boolean;
  readonly isInteractiveRole: boolean;
  readonly isPassiveRole: boolean;
  readonly hasInteractiveAction: boolean;
  readonly isSubtypeOf?: (child: string, ancestor: string) => boolean;
}): { readonly score: number; readonly matchedGoal: boolean } {
  const {
    node,
    actionName,
    workingMemory,
    goalSignals,
    roleTokens,
    isDataContainer,
    isInteractiveRole,
    isPassiveRole,
    hasInteractiveAction,
    isSubtypeOf
  } = params;
  let score = 0;
  let matchedGoal = false;

  if (actionName === "read_list") {
    score += goalSignals.prefersExtraction ? 10 : 3;
    if (isDataContainer) score += 8;
    const sizeSignal = countNodeSizeSignal(node);
    score += sizeSignal > 0 ? Math.round(Math.log2(sizeSignal + 1) * 6) : -3;
    if (hasAnyRoleToken(roleTokens, CHROME_CONTAINER_ROLES)) score -= 10;
    if (nodeHasChromeLabel(node)) score -= 8;
  } else if (isDataContainer) {
    score += goalSignals.prefersExtraction ? 4 : 2;
  } else if (isInteractiveRole || hasInteractiveAction) {
    score += goalSignals.prefersExtraction ? 2 : 4;
  } else if (isPassiveRole) {
    score -= 4;
  }

  if (goalSignals.prefersExtraction && actionName === "hover") {
    score -= 2;
  }

  const matchedPhrases = new Set<string>();
  const matchedTokens = new Set<string>();
  const matchedTaxonomyTokens = new Set<string>();
  const nodeConcepts = new Set<string>();
  let sawInformativeText = false;

  for (const [attrName, attrValue] of Object.entries(node.attributes)) {
    if (attrName === "role" || attrName === "kind" || typeof attrValue !== "string") continue;
    const trimmed = attrValue.trim();
    if (trimmed.length === 0) continue;
    sawInformativeText = true;
    const analyzed = analyzeText(trimmed);

    for (const phrase of goalSignals.phrases) {
      if (
        !matchedPhrases.has(phrase) &&
        analyzed.normalized.length > 0 &&
        analyzed.normalized.includes(phrase)
      ) {
        matchedPhrases.add(phrase);
        matchedGoal = true;
        score += 10;
      }
    }

    for (const token of [...analyzed.tokens, ...analyzed.lemmas]) {
      if (token.length <= 1 || STOP_WORDS.has(token)) continue;
      if (goalSignals.tokens.has(token) && !matchedTokens.has(token)) {
        matchedTokens.add(token);
        matchedGoal = true;
        score += 4;
        continue;
      }
      if (isSubtypeOf !== undefined) {
        for (const goalConcept of goalSignals.concepts) {
          if (
            !matchedTaxonomyTokens.has(goalConcept) &&
            isSubtypeOf(token, goalConcept)
          ) {
            matchedTaxonomyTokens.add(goalConcept);
            matchedGoal = true;
            score += 3;
          }
        }
      }
    }
  }

  const nodeObs = workingMemory.observationsByNodeId.get(node.nodeId) ?? [];
  for (const obs of nodeObs) {
    if (obs.predicate !== "phrase_concept") continue;
    const conceptArg = obs.args[1];
    if (conceptArg?.kind !== "literal" || typeof conceptArg.value !== "string") continue;
    const concept = conceptArg.value.toLowerCase();
    if (nodeConcepts.has(concept)) continue;
    nodeConcepts.add(concept);

    if (PREFERRED_CONTROL_CONCEPTS.has(concept)) {
      score += 2;
      if (goalSignals.prefersExtraction && (concept === "grid_container" || concept === "record_row" || concept === "next_batch")) {
        score += 3;
      }
      if (goalSignals.prefersDrillDown && (concept === "detail_target" || concept === "open_item" || concept === "previous_batch")) {
        score += 3;
      }
    }

    if (goalSignals.concepts.has(concept) || goalSignals.tokens.has(concept)) {
      matchedGoal = true;
      score += 4;
    } else if (isSubtypeOf !== undefined) {
      for (const goalConcept of goalSignals.concepts) {
        if (!matchedTaxonomyTokens.has(goalConcept) && isSubtypeOf(concept, goalConcept)) {
          matchedTaxonomyTokens.add(goalConcept);
          matchedGoal = true;
          score += 3;
        }
      }
    }
  }

  if (!sawInformativeText && nodeConcepts.size === 0) {
    score -= 2;
  }

  return { score, matchedGoal };
}

type RankedProbeCandidate = {
  readonly candidate: SafeProbeCandidate;
  readonly goalScore: number;
  readonly isReadOnly: boolean;
};

/**
 * Fail-closed goal-guided safe prober.
 * Selects the highest-ranked untried non-lasting `explorable: true` action candidate,
 * never dispatching a node-targeted action without `targetNodeId`, and preferring
 * goal-matching controls and read-only (`returns: "data"`) probes.
 */
export function selectSafeProbeCandidate(
  input: GoalGuidedSafeProbeInput
): SafeProbeCandidate | undefined {
  const { environment, workingMemory, triedProbeKeys, knowledgeBase, goal, inferenceState } = input;
  const effectiveKb = knowledgeBase ?? inferenceState?.kb;
  const goalSignals = extractGoalProbeSignals(goal);
  if (
    inferenceState !== undefined &&
    !goalSignals.concepts.has("auth_view") &&
    !goalSignals.concepts.has("login_control")
  ) {
    for (const [pred, facts] of inferenceState.derivedFactsByPredicate) {
      if (
        (pred === "auth_required" || pred.endsWith("auth_gate_active")) &&
        facts.some((f) => f.truth === "true")
      ) {
        return undefined;
      }
      if (
        pred === "view_state" &&
        facts.some((f) => f.truth === "true" && f.args[0]?.kind === "literal" && f.args[0].value === "auth_view")
      ) {
        return undefined;
      }
    }
  }
  const candidates: RankedProbeCandidate[] = [];
  const seenProbeKeys = new Set<string>();

  const sortedNodes = [...workingMemory.nodes.values()].sort((left, right) =>
    compareCodeUnits(left.nodeId, right.nodeId)
  );

  for (const node of sortedNodes) {
    if (node.attributes.disabled === true || node.attributes.hidden === true) continue;

    const sortedActions = [...node.actions].sort(compareCodeUnits);
    const roleTokens = extractRoleTokens(node);
    if (roleTokens.has("credential") || roleTokens.has("secret")) continue;
    const isDataContainer = hasAnyRoleToken(roleTokens, DATA_CONTAINER_ROLES);
    const isInteractiveRole = hasAnyRoleToken(roleTokens, INTERACTIVE_CONTROL_ROLES);
    const isPassiveRole = !isDataContainer && !isInteractiveRole && hasAnyRoleToken(roleTokens, PASSIVE_CONTENT_ROLES);
    const hasInteractiveAction = sortedActions.some((name) => {
      const actionDecl = environment.actions[name];
      return actionDecl !== undefined && !PASSIVE_PROBE_ACTIONS.has(name) && (actionDecl.returns === "view" || name === "read_list");
    });

    for (const actionName of sortedActions) {
      if (
        !isSafeExplorableCall({
          environment,
          actionName,
          targetNode: node
        })
      ) {
        continue;
      }

      const decl = environment.actions[actionName];
      const declaredSafety: ActionSafetyLevel = decl?.returns === "data" ? "read_only" : "reversible";
      const safety = resolveEffectiveSafety(declaredSafety, actionName, environment, effectiveKb);
      if (safety === "lasting") continue;

      const probeKey = buildSafeProbeKey(
        workingMemory.stateSignature,
        actionName,
        node.nodeId,
        EMPTY_PARAMS
      );
      if (triedProbeKeys.has(probeKey) || seenProbeKeys.has(probeKey)) {
        continue;
      }

      const { score: goalScore, matchedGoal } = scoreNodeForProbe({
        node,
        actionName,
        workingMemory,
        goalSignals,
        roleTokens,
        isDataContainer,
        isInteractiveRole,
        isPassiveRole,
        hasInteractiveAction,
        ...(effectiveKb !== undefined ? { isSubtypeOf: effectiveKb.isSubtypeOf } : {})
      });
      // Skip passive inspection probes (e.g. `read` / `hover`) on static boilerplate nodes
      // with no interactive role/action and zero goal relevance to prevent read storms.
      if (
        PASSIVE_PROBE_ACTIONS.has(actionName) &&
        !matchedGoal &&
        !hasInteractiveAction &&
        (isPassiveRole || (!isDataContainer && !isInteractiveRole))
      ) {
        continue;
      }
      seenProbeKeys.add(probeKey);

      const isReadOnly = safety === "read_only";
      const actionKey = buildActionKey(actionName, node.nodeId, EMPTY_PARAMS);

      candidates.push({
        goalScore,
        isReadOnly,
        candidate: {
          action: actionName,
          targetNodeId: node.nodeId,
          params: EMPTY_PARAMS,
          safety,
          actionKey,
          probeKey,
          rationale: `Goal-guided fail-closed safe probe on explorable non-lasting action "${actionName}" targeting node "${node.nodeId}" (score=${String(goalScore)}).`
        }
      });
    }
  }

  const sortedEnvActions = Object.keys(environment.actions).sort(compareCodeUnits);
  for (const actionName of sortedEnvActions) {
    const decl = environment.actions[actionName];
    if (decl === undefined) continue;
    // Never probe a node-targeted action (e.g. `read` with optional `target`) without a target ref.
    if (actionAcceptsNodeTarget(decl)) continue;
    if (!decl.params.safeParse({}).success) continue;
    if (
      !isSafeExplorableCall({
        environment,
        actionName
      })
    ) {
      continue;
    }

    const safety = resolveEffectiveSafety(
      decl.returns === "data" ? "read_only" : "reversible",
      actionName,
      environment,
      effectiveKb
    );
    if (safety === "lasting") continue;

    const probeKey = buildSafeProbeKey(
      workingMemory.stateSignature,
      actionName,
      undefined,
      EMPTY_PARAMS
    );
    if (triedProbeKeys.has(probeKey) || seenProbeKeys.has(probeKey)) {
      continue;
    }
    seenProbeKeys.add(probeKey);

    const isReadOnly = safety === "read_only";
    const actionKey = buildActionKey(actionName, undefined, EMPTY_PARAMS);

    candidates.push({
      goalScore: 0,
      isReadOnly,
      candidate: {
        action: actionName,
        params: EMPTY_PARAMS,
        safety,
        actionKey,
        probeKey,
        rationale: `Fail-closed safe probe on targetless explorable non-lasting action "${actionName}".`
      }
    });
  }

  if (candidates.length === 0) {
    return undefined;
  }

  candidates.sort((left, right) => {
    if (left.goalScore !== right.goalScore) {
      return right.goalScore - left.goalScore;
    }
    if (left.isReadOnly !== right.isReadOnly) {
      return left.isReadOnly ? -1 : 1;
    }
    const byAction = compareCodeUnits(left.candidate.action, right.candidate.action);
    if (byAction !== 0) return byAction;
    return compareCodeUnits(left.candidate.targetNodeId ?? "", right.candidate.targetNodeId ?? "");
  });

  return candidates[0]?.candidate;
}
