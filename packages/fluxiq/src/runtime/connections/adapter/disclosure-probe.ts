import type { GoalSpec, KnowledgeGap } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { environmentActionNodeParams } from "@fluxiq/contracts/environment-nodes";
import type {
  Environment,
  EnvironmentAction,
  EnvironmentActionCall,
  EnvironmentNodeAttributeMap,
  EnvironmentNodeAttributeValue
} from "@fluxiq/contracts/environment-nodes";
import type { FluxNodeTeacherOnGapMode } from "@fluxiq/contracts/fluxnode";
import type { ContrastiveProofTree } from "@fluxiq/contracts/connections";
import { analyzeText } from "../grounding/index.ts";
import type { InferenceState } from "../inference/index.ts";
import { compareCodeUnits, type CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import {
  DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES,
  buildSafeProbeKey,
  findActionInRecordings,
  resolveKnowledgeGap,
  type KnowledgeGapResolution,
  type KnowledgeGapTeacherPort,
  type SafeProbeCandidate
} from "../knowledge-gap/index.ts";
import { buildActionKey, resolveEffectiveSafety } from "../planner/index.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "../working-memory/index.ts";
import type { SymbolicFluxNodeTraceRecording } from "./types.ts";

const EMPTY_PARAMS: Readonly<Record<string, JsonValue>> = Object.freeze({});

const DISCLOSURE_GOAL_BINDING_KEYS = new Set<string>([
  "navCategory",
  "targetSection",
  "targetQuery",
  "filterOption",
  "searchQuery"
]);

const DISCLOSURE_TRIGGER_ACTIONS = new Set<string>(["click", "activate"]);

const DISCLOSURE_LABEL_PHRASES = new Set<string>([
  "menu",
  "browse",
  "browse all",
  "categories",
  "category",
  "all categories",
  "navigation",
  "nav",
  "filters",
  "filter",
  "show filters",
  "departments",
  "sections",
  "topics",
  "shop",
  "more",
  "show more",
  "explore",
  "options",
  "open menu",
  "show menu",
  "view all"
]);

const DISCLOSURE_TEXT_ATTRS = [
  "label",
  "name",
  "text",
  "title",
  "heading",
  "description"
] as const;

const FILTER_CUE_WORDS = new Set<string>(["filter", "filters", "facet", "facets", "refine"]);

const BLOCKED_DISCLOSURE_PATTERN =
  /\b(?:delete|remove|destroy|erase|trash|clear|buy|purchase|pay|order|cart|basket|bag|checkout|subscribe|unsubscribe|sign\s*in|signin|log\s*in|login|sign\s*up|signup|sign\s*out|logout|log\s*out|register|auth|account|submit|publish|post|send|confirm|save|accept|agree|allow\s+all|reject\s+all|consent|decline|cancel|uninstall|reset|deactivate|cookie|cookies)\b/i;

const EXPLICIT_DISCLOSURE_SCORE = 6;
const LABEL_ONLY_DISCLOSURE_SCORE = 2;
const GOAL_MATCH_DISCLOSURE_SCORE = 4;

/** Merges root and active subgoal input bindings for knowledge-gap probing. */
export function mergeActiveSubgoalForProbe(
  rootGoal: GoalSpec,
  activeSubgoal: GoalSpec | undefined
): GoalSpec {
  if (activeSubgoal === undefined || activeSubgoal === rootGoal) return rootGoal;
  const mergedInputs: Record<string, JsonValue> = {
    ...(rootGoal.inputBindings ?? {}),
    ...(activeSubgoal.inputBindings ?? {})
  };
  return {
    ...activeSubgoal,
    ...(Object.keys(mergedInputs).length > 0 ? { inputBindings: mergedInputs } : {})
  };
}

function hasGoalDisclosureBinding(goal: GoalSpec): boolean {
  const bindings = goal.inputBindings;
  if (bindings !== undefined) {
    for (const [key, value] of Object.entries(bindings)) {
      if (!DISCLOSURE_GOAL_BINDING_KEYS.has(key)) continue;
      if (typeof value === "string" && value.trim().length > 0) return true;
      if (typeof value !== "string" && value !== null && value !== undefined) return true;
    }
  }
  if (goal.kind === "sequence") {
    return goal.steps.some(hasGoalDisclosureBinding);
  }
  if (goal.kind === "any_of") {
    return goal.alternatives.some(hasGoalDisclosureBinding);
  }
  if (goal.kind === "for_each") {
    return hasGoalDisclosureBinding(goal.source) || hasGoalDisclosureBinding(goal.itemGoal);
  }
  return false;
}

function goalPrefersFilterDisclosure(goal: GoalSpec): boolean {
  const bindings = goal.inputBindings;
  if (bindings !== undefined) {
    const filterValue = bindings.filterOption;
    if (typeof filterValue === "string" && filterValue.trim().length > 0) return true;
  }
  if (goal.kind === "sequence") return goal.steps.some(goalPrefersFilterDisclosure);
  if (goal.kind === "any_of") return goal.alternatives.some(goalPrefersFilterDisclosure);
  if (goal.kind === "for_each") {
    return goalPrefersFilterDisclosure(goal.source) || goalPrefersFilterDisclosure(goal.itemGoal);
  }
  return false;
}

function isAuthGateActive(inferenceState: InferenceState): boolean {
  for (const [predicate, facts] of inferenceState.derivedFactsByPredicate) {
    if (
      (predicate === "auth_required" || predicate.endsWith("auth_gate_active")) &&
      facts.some((fact) => fact.truth === "true")
    ) {
      return true;
    }
    if (
      predicate === "view_state" &&
      facts.some(
        (fact) =>
          fact.truth === "true" &&
          fact.args[0]?.kind === "literal" &&
          fact.args[0].value === "auth_view"
      )
    ) {
      return true;
    }
  }
  return false;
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
      if (typeof entry !== "string") return undefined;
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
    if (converted !== undefined) result[key] = converted;
  }
  return result;
}

function actionAcceptsNodeTarget(decl: EnvironmentAction): boolean {
  return decl.offeredOn === "shown" || environmentActionNodeParams(decl).length > 0;
}

function isSafeDisclosureAction(params: {
  readonly environment: Environment;
  readonly knowledgeBase: CompiledKnowledgeBase | undefined;
  readonly actionName: string;
  readonly targetNode: WorkingMemoryNodeSnapshot;
}): boolean {
  const { environment, knowledgeBase, actionName, targetNode } = params;
  if (!DISCLOSURE_TRIGGER_ACTIONS.has(actionName)) return false;
  if (!Object.hasOwn(environment.actions, actionName)) return false;
  const decl = environment.actions[actionName];
  if (decl === undefined) return false;
  if (decl.explorable === false) return false;
  if (decl.lasting !== undefined) return false;
  if (decl.consequences !== undefined) return false;
  if (!actionAcceptsNodeTarget(decl)) return false;

  const probePayload: JsonObject = { target: targetNode.nodeId };
  if (!decl.params.safeParse(probePayload).success) return false;

  if (environment.lastingAct !== undefined) {
    const call: EnvironmentActionCall = {
      action: actionName,
      params: {},
      nodes: { target: toAttributeMap(targetNode.attributes) }
    };
    try {
      if (environment.lastingAct(call) !== undefined) return false;
    } catch {
      return false;
    }
  }

  return (
    resolveEffectiveSafety("read_only", actionName, environment, knowledgeBase) === "read_only"
  );
}

function collectNodeTextValues(node: WorkingMemoryNodeSnapshot): string[] {
  const values: string[] = [];
  for (const attr of DISCLOSURE_TEXT_ATTRS) {
    const raw = node.attributes[attr];
    if (typeof raw === "string" && raw.trim().length > 0) {
      values.push(raw.trim());
    }
  }
  return values;
}

function hasBlockedRoleOrText(node: WorkingMemoryNodeSnapshot): boolean {
  for (const attr of ["role", "kind"] as const) {
    const raw = node.attributes[attr];
    if (typeof raw !== "string") continue;
    const lower = raw.toLowerCase();
    if (lower.includes("credential") || lower.includes("secret")) return true;
  }
  for (const text of collectNodeTextValues(node)) {
    if (BLOCKED_DISCLOSURE_PATTERN.test(text)) return true;
  }
  return false;
}

function hasTruthyPopupCue(value: JsonValue | undefined): boolean {
  if (value === true) return true;
  if (typeof value !== "string") return false;
  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 && normalized !== "false" && normalized !== "none";
}

function classifyDisclosureNode(
  node: WorkingMemoryNodeSnapshot,
  prefersFilter: boolean
): number | undefined {
  if (node.attributes.disabled === true || node.attributes.hidden === true) return undefined;
  if (node.attributes.expanded === true || node.attributes.closed === false) return undefined;
  if (hasBlockedRoleOrText(node)) return undefined;

  const isExplicitlyCollapsed =
    node.attributes.closed === true ||
    node.attributes.expanded === false ||
    node.attributes.kind === "summary" ||
    node.attributes.role === "summary" ||
    hasTruthyPopupCue(node.attributes.haspopup);

  const isButtonLike = node.attributes.kind === "button" || node.attributes.role === "button";
  const texts = collectNodeTextValues(node);
  let matchesDisclosureLabel = false;
  let matchesFilterCue = false;

  for (const text of texts) {
    const analyzed = analyzeText(text);
    if (DISCLOSURE_LABEL_PHRASES.has(analyzed.normalized)) {
      matchesDisclosureLabel = true;
    }
    if (analyzed.tokens.some((token) => FILTER_CUE_WORDS.has(token))) {
      matchesFilterCue = true;
    }
  }

  if (!isExplicitlyCollapsed && !(isButtonLike && matchesDisclosureLabel)) {
    return undefined;
  }

  let score = isExplicitlyCollapsed ? EXPLICIT_DISCLOSURE_SCORE : LABEL_ONLY_DISCLOSURE_SCORE;
  if (matchesDisclosureLabel) score += LABEL_ONLY_DISCLOSURE_SCORE;
  if (prefersFilter && matchesFilterCue) score += GOAL_MATCH_DISCLOSURE_SCORE;
  if (!prefersFilter && matchesDisclosureLabel && !matchesFilterCue) {
    score += GOAL_MATCH_DISCLOSURE_SCORE;
  }
  return score;
}

/**
 * Selects a safe read-only collapsed disclosure toggle to open when a navigation, section,
 * query, or filter goal hits a `knowledge_gap` because the target is not yet visible.
 */
export function selectDisclosureProbeCandidate(input: {
  readonly environment: Environment;
  readonly workingMemory: WorkingMemoryState;
  readonly inferenceState: InferenceState;
  readonly goal: GoalSpec;
  readonly triedProbeKeys: ReadonlySet<string>;
  readonly previousDisclosureNodeId?: string | undefined;
}): SafeProbeCandidate | undefined {
  if (!hasGoalDisclosureBinding(input.goal)) return undefined;
  if (isAuthGateActive(input.inferenceState)) return undefined;

  const prefersFilter = goalPrefersFilterDisclosure(input.goal);
  const knowledgeBase = input.inferenceState.kb;
  const candidates: Array<{ readonly score: number; readonly candidate: SafeProbeCandidate }> = [];
  const sortedNodes = [...input.workingMemory.nodes.values()].sort((left, right) =>
    compareCodeUnits(left.nodeId, right.nodeId)
  );

  for (const node of sortedNodes) {
    if (node.nodeId === input.previousDisclosureNodeId) continue;
    const score = classifyDisclosureNode(node, prefersFilter);
    if (score === undefined) continue;

    const sortedActions = [...node.actions].sort(compareCodeUnits);
    for (const actionName of sortedActions) {
      if (
        !isSafeDisclosureAction({
          environment: input.environment,
          knowledgeBase,
          actionName,
          targetNode: node
        })
      ) {
        continue;
      }

      const probeKey = buildSafeProbeKey(
        input.workingMemory.stateSignature,
        actionName,
        node.nodeId,
        EMPTY_PARAMS
      );
      if (input.triedProbeKeys.has(probeKey)) continue;

      candidates.push({
        score,
        candidate: {
          action: actionName,
          targetNodeId: node.nodeId,
          params: EMPTY_PARAMS,
          safety: "read_only",
          actionKey: buildActionKey(actionName, node.nodeId, EMPTY_PARAMS),
          probeKey,
          rationale: `Safe read-only disclosure probe on collapsed toggle "${node.nodeId}" via "${actionName}" (score=${String(score)}).`
        }
      });
    }
  }

  if (candidates.length === 0) return undefined;
  candidates.sort((left, right) => {
    if (left.score !== right.score) return right.score - left.score;
    const byAction = compareCodeUnits(left.candidate.action, right.candidate.action);
    if (byAction !== 0) return byAction;
    return compareCodeUnits(
      left.candidate.targetNodeId ?? "",
      right.candidate.targetNodeId ?? ""
    );
  });
  return candidates[0]?.candidate;
}

/**
 * Resolves a knowledge gap while preserving escalation order:
 * 1. Stored offline recording lookup (zero live actions),
 * 2. Safe read-only collapsed disclosure probe for navigation/filter/search goals,
 * 3. Standard `resolveKnowledgeGap` (passive safe probe -> teacher -> person).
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
}): Promise<{ readonly resolution: KnowledgeGapResolution; readonly isDisclosureProbe: boolean }> {
  if (input.recordings !== undefined && input.recordings.length > 0) {
    const matched = findActionInRecordings({
      gap: input.gap,
      workingMemory: input.workingMemory,
      recordings: input.recordings,
      environment: input.environment,
      knowledgeBase: input.inferenceState.kb
    });
    if (matched !== undefined) {
      return {
        isDisclosureProbe: false,
        resolution: {
          status: "resolved",
          source: "offline_recording",
          action: matched.action,
          ...(matched.targetNodeId !== undefined ? { targetNodeId: matched.targetNodeId } : {}),
          params: matched.params,
          safety: matched.safety,
          actionKey: matched.actionKey,
          recordingStepIndex: matched.recordingStepIndex,
          matchKind: matched.matchKind,
          rationale: matched.rationale
        }
      };
    }
  }

  if (input.consecutiveNoProgressProbes < DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES) {
    const disclosureCandidate = selectDisclosureProbeCandidate({
      environment: input.environment,
      workingMemory: input.workingMemory,
      inferenceState: input.inferenceState,
      goal: input.goal,
      triedProbeKeys: input.triedProbeKeys,
      previousDisclosureNodeId: input.previousDisclosureNodeId
    });
    if (disclosureCandidate !== undefined) {
      return {
        isDisclosureProbe: true,
        resolution: {
          status: "resolved",
          source: "safe_probe",
          action: disclosureCandidate.action,
          ...(disclosureCandidate.targetNodeId !== undefined
            ? { targetNodeId: disclosureCandidate.targetNodeId }
            : {}),
          params: disclosureCandidate.params,
          safety: disclosureCandidate.safety,
          actionKey: disclosureCandidate.actionKey,
          probeKey: disclosureCandidate.probeKey,
          rationale: disclosureCandidate.rationale
        }
      };
    }
  }

  const resolution = await resolveKnowledgeGap({
    gap: input.gap,
    environment: input.environment,
    workingMemory: input.workingMemory,
    inferenceState: input.inferenceState,
    goal: input.goal,
    ...(input.recordings !== undefined ? { recordings: input.recordings } : {}),
    triedProbeKeys: input.triedProbeKeys,
    teacherOnGap: input.teacherOnGap,
    ...(input.teacherPort !== undefined ? { teacherPort: input.teacherPort } : {}),
    proofTree: input.proofTree,
    consecutiveNoProgressProbes: input.consecutiveNoProgressProbes,
    maxConsecutiveNoProgressProbes: DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES
  });
  return { resolution, isDisclosureProbe: false };
}
