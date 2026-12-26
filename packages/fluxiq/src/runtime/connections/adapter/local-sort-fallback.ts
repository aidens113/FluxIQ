import type { JsonValue } from "@fluxiq/contracts/core";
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
import { compareCodeUnits, type CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import {
  DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES,
  buildSafeProbeKey,
  findActionInRecordings,
  type KnowledgeGapResolution,
  type SafeProbeCandidate
} from "../knowledge-gap/index.ts";
import {
  buildActionKey,
  collectBatchReadFactKeys,
  computeViewReadProgress,
  evaluateGoalSatisfaction,
  findDegradableSortedResultsSequenceStep,
  hasApplicableSortTransitionForView,
  hasEnvironmentSortSatisfied,
  hasNextBatchControlInView,
  isSortedResultsViewStateTrue,
  resolveEffectiveSafety,
  resolveExtractGoalForSortFallback,
  type ActionHistoryEntry,
  type SymbolicDecision,
  type SymbolicRunTrackingState
} from "../planner/index.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "../working-memory/index.ts";
import type { SymbolicFluxNodeRunInput } from "./types.ts";

/**
 * Safety-net fallback: when a `knowledge_gap` occurs on an `extract_data` goal
 * carrying `extraction.sort.applyInEnvironment: true` (e.g. from a custom decider)
 * after rows have been collected and pagination/batchLimit is satisfied or exhausted
 * with no `sorted_results` or applicable sort transition candidate, completes cleanly
 * with locally sorted extraction instead of stalling in dead safe probes.
 */
export function tryLocalSortFallback(params: {
  readonly input: SymbolicFluxNodeRunInput;
  readonly decision: SymbolicDecision;
  readonly workingMemory: WorkingMemoryState;
  readonly inferenceState: InferenceState;
  readonly dataReturned: readonly JsonValue[];
  readonly history: readonly ActionHistoryEntry[];
  readonly trackingState: SymbolicRunTrackingState;
  readonly suppressed: ReadonlySet<string>;
}): SymbolicDecision | undefined {
  const {
    input,
    decision,
    workingMemory,
    inferenceState,
    dataReturned,
    history,
    trackingState,
    suppressed
  } = params;
  if (decision.status !== "knowledge_gap" || dataReturned.length === 0) return undefined;
  const extractGoal = resolveExtractGoalForSortFallback(
    input.goal,
    decision.goalEvaluation.activeSubgoal
  );
  const sortConfig = extractGoal?.extraction?.sort;
  if (extractGoal === undefined || sortConfig?.applyInEnvironment !== true) return undefined;
  if (hasEnvironmentSortSatisfied(inferenceState, workingMemory, sortConfig)) return undefined;

  const goalId = extractGoal.id ?? input.goal.id ?? extractGoal.kind;
  const hasSortCandidate = hasApplicableSortTransitionForView({
    kb: input.kb,
    inferenceState,
    workingMemory,
    inputBindings: { ...(input.goal.inputBindings ?? {}), ...(extractGoal.inputBindings ?? {}) },
    history,
    goalId,
    suppressedActionKeys: suppressed,
    environment: input.environment,
    activeGoalKind: extractGoal.kind
  });
  if (hasSortCandidate) return undefined;

  const readCollectionKeys = collectBatchReadFactKeys(inferenceState, workingMemory, trackingState);
  const progress = computeViewReadProgress({
    history,
    trackingState,
    readCollectionKeys,
    workingMemory,
    inferenceState,
    environment: input.environment,
    kb: input.kb
  });
  const hasNextBatchControl = hasNextBatchControlInView(workingMemory, inferenceState);
  const fallbackEval = evaluateGoalSatisfaction(
    input.goal,
    inferenceState,
    workingMemory,
    dataReturned,
    {
      batchesRead: trackingState.batchesRead ?? 0,
      distinctPagesRead: progress.distinctPagesRead,
      sameViewListsRead: progress.sameViewListsRead,
      hasUnreadListOnCurrentView: progress.hasUnreadListOnCurrentView,
      hasNextBatchControl,
      hasSortTransitionCandidate: false,
      allowLocalSortFallback: true,
      ...(trackingState.latchedStepIndices !== undefined
        ? { latchedStepIndices: trackingState.latchedStepIndices }
        : {}),
      ...(trackingState.visitedItemIds !== undefined
        ? { visitedItemIds: trackingState.visitedItemIds }
        : {}),
      ...(trackingState.forEachResults !== undefined
        ? { forEachResults: trackingState.forEachResults }
        : {})
    }
  );
  if (fallbackEval.truth !== "true") return undefined;

  return {
    status: "achieved",
    goalEvaluation: fallbackEval,
    ...(decision.latchedStepIndices !== undefined
      ? { latchedStepIndices: decision.latchedStepIndices }
      : {}),
    proofTree: decision.proofTree
  };
}

const EMPTY_PARAMS: Readonly<Record<string, JsonValue>> = Object.freeze({});
const SORT_DISCLOSURE_ACTIONS = new Set(["click", "activate"]);
const SORT_DISCLOSURE_TEXT_ATTRS = ["label", "name", "text", "title", "heading", "description"] as const;
const SORT_CUE_TOKENS = new Set(["sort", "sorting", "sorted", "filter", "filters", "refine", "options"]);
const ORDER_BY_PATTERN = /\border\s+by\b/i;
const BLOCKED_SORT_DISCLOSURE_PATTERN =
  /\b(?:delete|remove|destroy|erase|clear|buy|purchase|pay|subscribe|unsubscribe|sign\s*in|signin|log\s*in|login|sign\s*up|signup|sign\s*out|logout|log\s*out|register|auth|account|submit|publish|post|send|confirm|save|accept|agree|decline|cancel|uninstall|reset|deactivate)\b/i;
const BLOCKING_ALWAYS_VIEW_STATES = new Set([
  "auth_gate", "auth_view", "loading", "loading_state", "busy",
  "modal", "interstitial", "validation_error"
]);
const CONDITIONAL_OVERLAY_VIEW_STATES = new Set(["overlay", "dialog", "popup", "popover"]);
const ALWAYS_BLOCKING_OVERLAY_PREDICATES = new Set(["modal_active", "modal_open"]);
const CONDITIONAL_OVERLAY_PREDICATES = new Set([
  "overlay_active", "dialog_active", "overlay_present", "dialog_open"
]);
const ALWAYS_BLOCKING_OVERLAY_ROLES = new Set(["modal", "alertdialog"]);
const CONDITIONAL_OVERLAY_ROLES = new Set(["dialog", "popover", "overlay"]);
const MODAL_OVERLAY_KINDS = new Set(["modal", "alertdialog", "interstitial"]);
const BLOCKING_CONTEXT_OVERLAY_PATTERN = /\b(?:modal|alertdialog|interstitial|blocking)\b/i;

function toAttrValue(value: JsonValue): EnvironmentNodeAttributeValue | undefined {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const strings = value.filter((item): item is string => typeof item === "string");
    return strings.length === value.length ? strings : undefined;
  }
  if (value !== null && typeof value === "object") {
    const record: Record<string, string> = {};
    for (const [k, v] of Object.entries(value)) {
      if (typeof v !== "string") return undefined;
      record[k] = v;
    }
    return record;
  }
  return undefined;
}

function toAttrMap(attributes: Readonly<Record<string, JsonValue>>): EnvironmentNodeAttributeMap {
  const out: EnvironmentNodeAttributeMap = {};
  for (const [k, v] of Object.entries(attributes)) {
    const conv = toAttrValue(v);
    if (conv !== undefined) out[k] = conv;
  }
  return out;
}

function hasTruthyCue(value: JsonValue | undefined): boolean {
  if (value === true) return true;
  if (typeof value !== "string") return false;
  const norm = value.trim().toLowerCase();
  return norm.length > 0 && norm !== "false" && norm !== "none";
}

function readNodeRoles(node: WorkingMemoryNodeSnapshot): string[] {
  const out: string[] = [];
  for (const attr of ["role", "kind"] as const) {
    const raw = node.attributes[attr];
    if (typeof raw === "string" && raw.trim().length > 0) out.push(raw.trim().toLowerCase());
  }
  return out;
}

function hasBlockingCoverage(value: JsonValue | undefined): boolean {
  if (typeof value === "number") return Number.isFinite(value) && value > 0;
  if (value === true) return true;
  if (Array.isArray(value)) return value.length > 0;
  return false;
}

function isNodeBlockingOverlay(node: WorkingMemoryNodeSnapshot): boolean {
  if (
    node.attributes.modal === true ||
    node.attributes.overlay === true ||
    node.attributes.loading === true ||
    node.attributes.busy === true ||
    node.attributes.blocking === true ||
    hasBlockingCoverage(node.attributes.covers)
  ) {
    return true;
  }
  return readNodeRoles(node).some((r) => ALWAYS_BLOCKING_OVERLAY_ROLES.has(r));
}

function hasVisibleNonBlockingConditionalOverlayNode(
  workingMemory: WorkingMemoryState
): boolean {
  for (const node of workingMemory.nodes.values()) {
    if (
      node.attributes.hidden === true ||
      node.attributes.closed === true ||
      node.attributes.open === false
    ) {
      continue;
    }
    if (isNodeBlockingOverlay(node)) continue;
    if (readNodeRoles(node).some((r) => CONDITIONAL_OVERLAY_ROLES.has(r))) return true;
    const zone =
      typeof node.attributes.zone === "string"
        ? node.attributes.zone.trim().toLowerCase()
        : undefined;
    if (zone === "overlay") return true;
    const layer =
      typeof node.attributes.layer === "string"
        ? node.attributes.layer.trim().toLowerCase()
        : undefined;
    if (layer === "dialog") return true;
  }
  return false;
}

function hasBlockingOverlayInWorkingMemory(workingMemory: WorkingMemoryState): boolean {
  for (const node of workingMemory.nodes.values()) {
    if (node.attributes.hidden === true) continue;
    if (node.attributes.covered === true) return true;
    if (node.attributes.closed === true || node.attributes.open === false) continue;
    if (
      node.attributes.modal === true ||
      node.attributes.blocking === true ||
      hasBlockingCoverage(node.attributes.covers)
    ) {
      return true;
    }
  }
  return false;
}

function hasExtractableCollectionInView(
  workingMemory: WorkingMemoryState,
  environment: Environment
): boolean {
  for (const node of workingMemory.nodes.values()) {
    if (node.attributes.hidden === true) continue;
    for (const action of node.actions) {
      const spec = environment.actions[action];
      if (spec?.returns === "data" && spec.offeredOn !== "shown") {
        return true;
      }
    }
  }
  return false;
}

/**
 * Returns true when the current view is unsettled, loading, gated by authentication,
 * or blocked by an active blocking overlay/modal/validation error (never degrade `sorted_results` then).
 * Passive non-modal, non-covering drawers/dialogs do not block sort degradation, and
 * background-timer `settled: false` views do not block once an extractable collection is
 * already rendered and at least one probe confirmed no loading state or sort control appeared.
 */
export function isViewBlockedForSortDegrade(
  workingMemory: WorkingMemoryState,
  inferenceState: InferenceState,
  options?: { readonly allowUnsettledWithCollection?: boolean | undefined }
): boolean {
  if (!workingMemory.settled && options?.allowUnsettledWithCollection !== true) return true;
  for (const fact of inferenceState.derivedFactsByPredicate.get("view_blocked") ?? []) {
    if (fact.truth === "true") return true;
  }
  for (const obs of workingMemory.observationsByPredicate.get("view_blocked") ?? []) {
    if (obs.truth === "true") return true;
  }
  for (const fact of inferenceState.derivedFactsByPredicate.get("workflow_status") ?? []) {
    if (fact.truth === "true" && fact.args[0]?.kind === "literal" && fact.args[0].value === "blocked") return true;
  }
  const hasBlockingOverlay = hasBlockingOverlayInWorkingMemory(workingMemory);
  for (const [predicate, facts] of inferenceState.derivedFactsByPredicate) {
    if (
      (predicate === "auth_required" ||
        predicate.endsWith("auth_gate_active") ||
        ALWAYS_BLOCKING_OVERLAY_PREDICATES.has(predicate)) &&
      facts.some((f) => f.truth === "true")
    ) {
      return true;
    }
    if (
      (CONDITIONAL_OVERLAY_PREDICATES.has(predicate) || predicate.endsWith("overlay_active")) &&
      facts.some(
        (f) =>
          f.truth === "true" &&
          (hasBlockingOverlay ||
            (f.args[0]?.kind === "literal" &&
              typeof f.args[0].value === "string" &&
              MODAL_OVERLAY_KINDS.has(f.args[0].value.toLowerCase())))
      )
    ) {
      return true;
    }
    if (
      predicate === "view_state" &&
      facts.some(
        (f) =>
          f.truth === "true" &&
          f.args[0]?.kind === "literal" &&
          typeof f.args[0].value === "string" &&
          (BLOCKING_ALWAYS_VIEW_STATES.has(f.args[0].value) ||
            (hasBlockingOverlay && CONDITIONAL_OVERLAY_VIEW_STATES.has(f.args[0].value)))
      )
    ) {
      return true;
    }
  }
  for (const obs of workingMemory.observationsByPredicate.get("view_state") ?? []) {
    if (
      obs.truth === "true" &&
      obs.args[0]?.kind === "literal" &&
      typeof obs.args[0].value === "string" &&
      (BLOCKING_ALWAYS_VIEW_STATES.has(obs.args[0].value) ||
        (hasBlockingOverlay && CONDITIONAL_OVERLAY_VIEW_STATES.has(obs.args[0].value)))
    ) {
      return true;
    }
  }
  for (const key of ["modal", "loading"] as const) {
    const val = workingMemory.context[key]?.trim().toLowerCase();
    if (val !== undefined && val.length > 0 && val !== "false" && val !== "none") return true;
  }
  let hasExplainingOverlayNode: boolean | undefined;
  for (const key of ["dialog", "overlay"] as const) {
    const val = workingMemory.context[key]?.trim().toLowerCase();
    if (val === undefined || val.length === 0 || val === "false" || val === "none") continue;
    if (hasBlockingOverlay || BLOCKING_CONTEXT_OVERLAY_PATTERN.test(val)) return true;
    hasExplainingOverlayNode ??= hasVisibleNonBlockingConditionalOverlayNode(workingMemory);
    if (!hasExplainingOverlayNode) return true;
  }
  for (const node of workingMemory.nodes.values()) {
    if (node.attributes.hidden === true || node.attributes.closed === true || node.attributes.open === false) continue;
    if (isNodeBlockingOverlay(node)) return true;
    if (hasBlockingOverlay && readNodeRoles(node).some((r) => CONDITIONAL_OVERLAY_ROLES.has(r))) return true;
  }
  return false;
}

function isGroundedSortControl(workingMemory: WorkingMemoryState, nodeId: string): boolean {
  for (const obs of workingMemory.observationsByNodeId.get(nodeId) ?? []) {
    if (obs.predicate !== "phrase_concept" || obs.truth !== "true") continue;
    const concept = obs.args[1]?.kind === "literal" ? obs.args[1].value : undefined;
    const polarity = obs.args[2]?.kind === "literal" ? obs.args[2].value : undefined;
    if (concept === "sort_control" && polarity !== "negative") return true;
  }
  return false;
}

function isSafeReadOnlyDisclosureAction(
  environment: Environment,
  kb: CompiledKnowledgeBase,
  actionName: string,
  decl: EnvironmentAction,
  targetNode: WorkingMemoryNodeSnapshot
): boolean {
  if (!SORT_DISCLOSURE_ACTIONS.has(actionName)) return false;
  if (decl.offeredOn !== "shown" && environmentActionNodeParams(decl).length === 0) return false;
  if (decl.explorable === false || decl.lasting !== undefined || decl.consequences !== undefined) return false;
  const nodeParamKey = environmentActionNodeParams(decl)[0] ?? "target";
  if (!decl.params.safeParse({ [nodeParamKey]: targetNode.nodeId }).success) return false;
  if (environment.lastingAct !== undefined) {
    const call: EnvironmentActionCall = {
      action: actionName,
      params: {},
      nodes: { target: toAttrMap(targetNode.attributes) }
    };
    try {
      if (environment.lastingAct(call) !== undefined) return false;
    } catch {
      return false;
    }
  }
  return resolveEffectiveSafety("read_only", actionName, environment, kb) === "read_only";
}

function selectSortDisclosureProbeCandidate(params: {
  readonly environment: Environment;
  readonly workingMemory: WorkingMemoryState;
  readonly kb: CompiledKnowledgeBase;
  readonly triedProbeKeys: ReadonlySet<string>;
  readonly triedSortDisclosureNodeIds: ReadonlySet<string>;
  readonly consecutiveNoProgressProbes: number;
}): SafeProbeCandidate | undefined {
  const { environment, workingMemory, kb, triedProbeKeys, triedSortDisclosureNodeIds, consecutiveNoProgressProbes } = params;
  if (consecutiveNoProgressProbes >= DEFAULT_MAX_CONSECUTIVE_NO_PROGRESS_PROBES) return undefined;

  const candidates: Array<{ readonly score: number; readonly candidate: SafeProbeCandidate }> = [];
  const sortedNodes = [...workingMemory.nodes.values()].sort((a, b) => compareCodeUnits(a.nodeId, b.nodeId));
  for (const node of sortedNodes) {
    if (triedSortDisclosureNodeIds.has(node.nodeId)) continue;
    if (node.attributes.hidden === true || node.attributes.disabled === true) continue;
    if (node.attributes.expanded === true || node.attributes.closed === false || node.attributes.open === true) continue;
    const roles = readNodeRoles(node);
    if (roles.some((r) => r.includes("credential") || r.includes("secret"))) continue;
    const texts: string[] = [];
    for (const attr of SORT_DISCLOSURE_TEXT_ATTRS) {
      const raw = node.attributes[attr];
      if (typeof raw === "string" && raw.trim().length > 0) texts.push(raw.trim());
    }
    if (texts.some((t) => BLOCKED_SORT_DISCLOSURE_PATTERN.test(t))) continue;

    const groundedSort = isGroundedSortControl(workingMemory, node.nodeId);
    const isCollapsed =
      node.attributes.closed === true ||
      node.attributes.expanded === false ||
      roles.includes("summary") ||
      hasTruthyCue(node.attributes.haspopup);
    let score = 0;
    if (groundedSort) {
      score = isCollapsed ? 10 : 8;
    } else if (isCollapsed) {
      const hasSortWord = texts.some((t) => {
        if (ORDER_BY_PATTERN.test(t)) return true;
        return analyzeText(t).tokens.some((tok) => tok === "sort" || tok === "sorting" || tok === "sorted");
      });
      const hasFilterOrOptions = texts.some((t) =>
        analyzeText(t).tokens.some((tok) => SORT_CUE_TOKENS.has(tok))
      );
      if (hasSortWord) score = 7;
      else if (hasFilterOrOptions) score = 4;
    }
    if (score === 0) continue;

    for (const actionName of [...node.actions].sort(compareCodeUnits)) {
      const decl = Object.hasOwn(environment.actions, actionName) ? environment.actions[actionName] : undefined;
      if (decl === undefined || !isSafeReadOnlyDisclosureAction(environment, kb, actionName, decl, node)) continue;
      const probeKey = buildSafeProbeKey(workingMemory.stateSignature, actionName, node.nodeId, EMPTY_PARAMS);
      if (triedProbeKeys.has(probeKey)) continue;
      candidates.push({
        score,
        candidate: {
          action: actionName,
          targetNodeId: node.nodeId,
          params: EMPTY_PARAMS,
          safety: "read_only",
          actionKey: buildActionKey(actionName, node.nodeId, EMPTY_PARAMS),
          probeKey,
          rationale: `Safe read-only sort disclosure probe on "${node.nodeId}" via "${actionName}" (score=${String(score)}).`
        }
      });
    }
  }
  candidates.sort((a, b) =>
    a.score !== b.score
      ? b.score - a.score
      : compareCodeUnits(a.candidate.action, b.candidate.action) ||
        compareCodeUnits(a.candidate.targetNodeId ?? "", b.candidate.targetNodeId ?? "")
  );
  return candidates[0]?.candidate;
}

/** Result of checking whether an active `sorted_results` sequence step should probe or degrade to local sort. */
export type SortedResultsDegradeDecision =
  | { readonly status: "none" }
  | { readonly status: "probe"; readonly resolution: KnowledgeGapResolution; readonly targetNodeId: string }
  | {
      readonly status: "degrade";
      readonly stepIndex: number;
      readonly latchedStepIndices: ReadonlySet<number>;
      readonly allowLocalSortFallback: boolean;
    };

/**
 * When a `sequence` goal is blocked in `knowledge_gap` at an `achieve_facts` step requiring ONLY
 * `view_state("sorted_results")` and a subsequent `extract_data` or `for_each.source` step defines
 * `extraction.sort`:
 * - Never skips if `view_state("sorted_results")` is true, view is blocked (overlay/auth/loading),
 *   an applicable sort transition rule exists, or offline recordings match.
 * - Probes any untried safe sort/filter disclosure trigger FIRST so genuine environment sorting wins.
 * - Otherwise latches the `sorted_results` step and sets `allowLocalSortFallback` when no sort
 *   transition applies on the subsequent extraction step either, letting extraction sort rows locally.
 */
export function evaluateSortedResultsSequenceStepDegrade(params: {
  readonly input: SymbolicFluxNodeRunInput;
  readonly decision: SymbolicDecision;
  readonly workingMemory: WorkingMemoryState;
  readonly inferenceState: InferenceState;
  readonly history: readonly ActionHistoryEntry[];
  readonly trackingState: SymbolicRunTrackingState;
  readonly suppressed: ReadonlySet<string>;
  readonly triedProbeKeys: ReadonlySet<string>;
  readonly triedSortDisclosureNodeIds: ReadonlySet<string>;
  readonly consecutiveNoProgressProbes: number;
}): SortedResultsDegradeDecision {
  const {
    input,
    decision,
    workingMemory,
    inferenceState,
    history,
    trackingState,
    suppressed,
    triedProbeKeys,
    triedSortDisclosureNodeIds,
    consecutiveNoProgressProbes
  } = params;
  if (decision.status !== "knowledge_gap" || decision.goalEvaluation.truth !== "unknown") {
    return { status: "none" };
  }
  const mergedLatched = new Set<number>([
    ...(trackingState.latchedStepIndices ?? []),
    ...(decision.latchedStepIndices ?? [])
  ]);
  const degradable = findDegradableSortedResultsSequenceStep(input.goal, mergedLatched);
  if (degradable === undefined) return { status: "none" };
  if (isSortedResultsViewStateTrue(inferenceState, workingMemory)) return { status: "none" };
  const allowUnsettledWithCollection =
    consecutiveNoProgressProbes >= 1 &&
    hasExtractableCollectionInView(workingMemory, input.environment);
  if (
    isViewBlockedForSortDegrade(workingMemory, inferenceState, {
      allowUnsettledWithCollection
    })
  ) {
    return { status: "none" };
  }

  const stepBindings = {
    ...(input.goal.inputBindings ?? {}),
    ...inferenceState.inputBindings,
    ...(degradable.step.inputBindings ?? {})
  };
  const stepGoalId = degradable.step.id ?? input.goal.id ?? degradable.step.kind;
  if (
    hasApplicableSortTransitionForView({
      kb: input.kb,
      inferenceState,
      workingMemory,
      inputBindings: stepBindings,
      history,
      goalId: stepGoalId,
      suppressedActionKeys: suppressed,
      environment: input.environment,
      activeGoalKind: degradable.step.kind
    })
  ) {
    return { status: "none" };
  }
  if (input.gapRecordings !== undefined && input.gapRecordings.length > 0 && decision.gap !== undefined) {
    const matched = findActionInRecordings({
      gap: decision.gap,
      workingMemory,
      recordings: input.gapRecordings,
      environment: input.environment,
      knowledgeBase: input.kb
    });
    if (matched !== undefined) return { status: "none" };
  }

  const probe = selectSortDisclosureProbeCandidate({
    environment: input.environment,
    workingMemory,
    kb: input.kb,
    triedProbeKeys,
    triedSortDisclosureNodeIds,
    consecutiveNoProgressProbes
  });
  if (probe !== undefined && probe.targetNodeId !== undefined) {
    return {
      status: "probe",
      targetNodeId: probe.targetNodeId,
      resolution: {
        status: "resolved",
        source: "safe_probe",
        action: probe.action,
        targetNodeId: probe.targetNodeId,
        params: probe.params,
        safety: probe.safety,
        actionKey: probe.actionKey,
        probeKey: probe.probeKey,
        rationale: probe.rationale
      }
    };
  }

  const subExtract = degradable.subsequentExtractGoal;
  const subGoalId = subExtract.id ?? input.goal.id ?? subExtract.kind;
  const subBindings = { ...(input.goal.inputBindings ?? {}), ...(subExtract.inputBindings ?? {}) };
  const hasSortForSubsequent = hasApplicableSortTransitionForView({
    kb: input.kb,
    inferenceState,
    workingMemory,
    inputBindings: subBindings,
    history,
    goalId: subGoalId,
    suppressedActionKeys: suppressed,
    environment: input.environment,
    activeGoalKind: subExtract.kind
  });
  mergedLatched.add(degradable.stepIndex);
  return {
    status: "degrade",
    stepIndex: degradable.stepIndex,
    latchedStepIndices: mergedLatched,
    allowLocalSortFallback: !hasSortForSubsequent
  };
}
