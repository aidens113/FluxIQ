import { serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type {
  ActionSafetyLevel, ContrastiveProofTree, FactTerm, GoalSpec,
  SymbolicObservation, TransitionExpectation, TransitionRule, ViewStateDiff
} from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { environmentViewWithoutSecrets } from "@fluxiq/contracts/environment-nodes";
import type {
  Environment, EnvironmentActionCall, EnvironmentNodeAttributeMap,
  EnvironmentNodeAttributeValue, EnvironmentView
} from "@fluxiq/contracts/environment-nodes";
import { runStratifiedInference, substituteTerm, type InferenceState } from "../inference/index.ts";
import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import {
  checkSingleExpectation, classifyExecutionOutcome,
  type ExecutionOutcomeClassification, type ObservedTransitionSample
} from "../learning/index.ts";
import {
  buildSuppressedCandidateKey, decideNextSymbolicStep, resolveEffectiveSafety,
  type ActionHistoryEntry, type SymbolicDecision, type SymbolicRunTrackingState
} from "../planner/index.ts";
import type { WorkingMemoryNodeSnapshot, WorkingMemoryState } from "../working-memory/index.ts";
import type { SymbolicActionDispatchPort, SymbolicActionDispatchResult } from "./types.ts";

/** Maximum bounded 1-hop reversible rollbacks permitted per `beforeStateSignature`. */
export const MAX_ROLLBACKS_PER_STATE = 2;

const OVERLAY_ROLES = new Set(["dialog", "alertdialog", "modal", "popover", "overlay"]);
const OVERLAY_VIEW_STATES = new Set([
  "overlay", "dialog", "modal", "popup", "popover", "cookie_banner", "interstitial"
]);
const OVERLAY_PREDICATES = new Set([
  "overlay_active", "dialog_active", "modal_active", "overlay_present", "dialog_open", "modal_open"
]);

/** Session-scoped expectation auditor state (suppressed candidates and rollback counters). */
export type ExecutionMonitorState = {
  readonly suppressedCandidates: Set<string>;
  readonly rollbacksByState: Map<string, number>;
};

/** Outcome emitted by `auditAndMaybeRollbackExecution` after a rule-driven dispatch. */
export type ExecutionAuditOutcome =
  | "matched" | "environment_fault" | "no_effect" | "logical_counterexample"
  | "wrong_transition" | "view_blocked_dead_end" | "skipped";

/** One failed `TransitionExpectation` check diagnostic. */
export type FailedExpectationCheck = {
  readonly expected: string;
  readonly observed: string;
};

/** Safe 1-hop undo command dispatched to recover from a strictly reversible dead-end. */
export type UndoDispatchSpec = {
  readonly action: string;
  readonly params: JsonObject;
  readonly safety: ActionSafetyLevel;
};

/** Result of auditing one post-act transition and optionally executing bounded 1-hop undo. */
export type ExecutionAuditResult = {
  readonly outcome: ExecutionAuditOutcome;
  readonly classification?: ExecutionOutcomeClassification;
  readonly suppressCandidateKey?: string;
  readonly failedExpectations: readonly FailedExpectationCheck[];
  readonly rolledBack: boolean;
  readonly shouldUnlatchPriorSequenceStep: boolean;
  readonly rollbackAction?: UndoDispatchSpec;
  readonly effectiveView: EnvironmentView;
  readonly effectiveMemory: WorkingMemoryState;
  readonly effectiveObservedAtMs: number;
  readonly reason?: string;
};

/** Inputs accepted by `auditAndMaybeRollbackExecution`. */
export type AuditExecutionInput = {
  readonly monitorState: ExecutionMonitorState;
  readonly environment: Environment;
  readonly kb: CompiledKnowledgeBase;
  readonly goal: GoalSpec;
  readonly skipInference: boolean;
  readonly isSafeProbe: boolean;
  readonly beforeMemory: WorkingMemoryState;
  readonly beforeInference: InferenceState;
  readonly afterMemory: WorkingMemoryState;
  readonly afterView: EnvironmentView;
  readonly afterObservedAtMs: number;
  readonly diff: ViewStateDiff;
  readonly action: string;
  readonly targetNodeId?: string;
  readonly targetNode?: WorkingMemoryNodeSnapshot;
  readonly params: Readonly<Record<string, JsonValue>>;
  readonly safety: ActionSafetyLevel;
  readonly dispatchResult: SymbolicActionDispatchResult;
  readonly proofTree: ContrastiveProofTree;
  readonly history: readonly ActionHistoryEntry[];
  readonly dataReturned: readonly JsonValue[];
  readonly trackingState: SymbolicRunTrackingState;
  readonly dispatch: SymbolicActionDispatchPort;
  readonly getView: () => Promise<EnvironmentView> | EnvironmentView;
  readonly ingestView: (view: EnvironmentView, previous: WorkingMemoryState, observedAtMs: number) => WorkingMemoryState;
  readonly nextObservedAtMs: () => number;
};

/** Allocates fresh session-scoped state for the online expectation auditor. */
export function createExecutionMonitorState(): ExecutionMonitorState {
  return { suppressedCandidates: new Set<string>(), rollbacksByState: new Map<string, number>() };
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

function isLastingActBlocked(
  environment: Environment,
  actionName: string,
  targetNode: WorkingMemoryNodeSnapshot | undefined
): boolean {
  if (environment.lastingAct === undefined) return false;
  const targetAttrs: EnvironmentNodeAttributeMap = {};
  for (const [key, value] of Object.entries(targetNode?.attributes ?? {})) {
    const converted = toAttributeValue(value);
    if (converted !== undefined) targetAttrs[key] = converted;
  }
  const call: EnvironmentActionCall = {
    action: actionName,
    params: {},
    nodes: targetNode !== undefined ? { target: targetAttrs } : {}
  };
  try {
    return environment.lastingAct(call) !== undefined;
  } catch {
    return true;
  }
}

function isActionStrictlyReversible(params: {
  readonly environment: Environment;
  readonly kb: CompiledKnowledgeBase;
  readonly action: string;
  readonly safety: ActionSafetyLevel;
  readonly targetNode?: WorkingMemoryNodeSnapshot;
  readonly dispatchLasting?: string;
}): boolean {
  const { environment, kb, action, safety, targetNode, dispatchLasting } = params;
  if (safety !== "reversible" || dispatchLasting !== undefined) return false;
  if (!Object.hasOwn(environment.actions, action)) return false;
  const decl = environment.actions[action];
  if (decl === undefined || decl.lasting !== undefined || decl.consequences !== undefined) return false;
  if (resolveEffectiveSafety(safety, action, environment, kb) !== "reversible") return false;
  return !isLastingActBlocked(environment, action, targetNode);
}

function isSafeUndoAction(
  environment: Environment,
  kb: CompiledKnowledgeBase,
  actionName: string,
  payload: JsonObject
): boolean {
  if (!Object.hasOwn(environment.actions, actionName)) return false;
  const decl = environment.actions[actionName];
  if (decl === undefined || decl.explorable === false || decl.lasting !== undefined || decl.consequences !== undefined) {
    return false;
  }
  if (!decl.params.safeParse(payload).success) return false;
  if (isLastingActBlocked(environment, actionName, undefined)) return false;
  return resolveEffectiveSafety("reversible", actionName, environment, kb) !== "lasting";
}

function hasActiveOverlay(wm: WorkingMemoryState, inf: InferenceState | undefined): boolean {
  if (inf !== undefined) {
    for (const [predicate, facts] of inf.derivedFactsByPredicate) {
      if ((OVERLAY_PREDICATES.has(predicate) || predicate.endsWith("overlay_active")) && facts.some((f) => f.truth === "true")) {
        return true;
      }
      if (predicate === "view_state" && facts.some((f) => f.truth === "true" && f.args[0]?.kind === "literal" && typeof f.args[0].value === "string" && OVERLAY_VIEW_STATES.has(f.args[0].value))) {
        return true;
      }
    }
  }
  for (const key of ["dialog", "overlay", "modal"] as const) {
    const val = wm.context[key]?.trim().toLowerCase();
    if (val !== undefined && val.length > 0 && val !== "false" && val !== "none") return true;
  }
  for (const node of wm.nodes.values()) {
    if (node.attributes.hidden === true || node.attributes.closed === true || node.attributes.open === false) continue;
    const role = typeof node.attributes.role === "string" ? node.attributes.role.trim().toLowerCase() : "";
    const kind = typeof node.attributes.kind === "string" ? node.attributes.kind.trim().toLowerCase() : "";
    if (OVERLAY_ROLES.has(role) || OVERLAY_ROLES.has(kind) || node.attributes.modal === true || node.attributes.overlay === true) {
      return true;
    }
  }
  return false;
}

const hasViewBlocked = (wm: WorkingMemoryState, inf: InferenceState | undefined): boolean =>
  inf?.derivedFactsByPredicate.get("view_blocked")?.some((f) => f.truth === "true") === true ||
  wm.observationsByPredicate.get("view_blocked")?.some((o) => o.truth === "true") === true;

const ruleExpectsViewBlocked = (rule: TransitionRule): boolean =>
  rule.expect.some((exp) => exp.kind === "fact" && exp.atom.predicate === "view_blocked" && (exp.truth ?? "true") === "true");

function selectSafeUndoAction(
  environment: Environment,
  kb: CompiledKnowledgeBase,
  afterMemory: WorkingMemoryState,
  afterInference: InferenceState | undefined,
  isBlockedDeadEnd: boolean
): UndoDispatchSpec | undefined {
  const escParams: JsonObject = { key: "Escape" };
  if (hasActiveOverlay(afterMemory, afterInference) && isSafeUndoAction(environment, kb, "keypress", escParams)) {
    return { action: "keypress", params: escParams, safety: "reversible" };
  }
  if (isSafeUndoAction(environment, kb, "back", {})) {
    return { action: "back", params: {}, safety: "reversible" };
  }
  if (isBlockedDeadEnd && isSafeUndoAction(environment, kb, "keypress", escParams)) {
    return { action: "keypress", params: escParams, safety: "reversible" };
  }
  return undefined;
}

function isExpectedValueAlreadyPresentBefore(
  expectation: TransitionExpectation,
  beforeMemory: WorkingMemoryState,
  bindings: Readonly<Record<string, FactTerm>>,
  inputBindings: Readonly<Record<string, JsonValue>> | undefined,
  targetNodeId: string | undefined
): boolean {
  const resolveExpected = (term: FactTerm | undefined): JsonValue | undefined => {
    if (term === undefined) return undefined;
    const sub = substituteTerm(term, bindings);
    if (sub.kind === "literal") return sub.value;
    if (sub.kind === "nodeId") return sub.nodeId;
    if (inputBindings !== undefined) {
      if (Object.hasOwn(inputBindings, sub.name)) return inputBindings[sub.name];
      const stripped = sub.name.startsWith("$") ? sub.name.slice(1) : sub.name;
      if (Object.hasOwn(inputBindings, stripped)) return inputBindings[stripped];
    }
    return undefined;
  };
  if (expectation.kind === "context_changed") {
    const expected = resolveExpected(expectation.expectedValue);
    const beforeVal = beforeMemory.context[expectation.field];
    return expected !== undefined && beforeVal !== undefined && serializeCanonicalJson(beforeVal) === serializeCanonicalJson(expected);
  }
  if (expectation.kind === "attr_changed") {
    const expected = resolveExpected(expectation.expectedValue);
    const resolvedTarget = substituteTerm(expectation.target, bindings);
    const nodeId = resolvedTarget.kind === "nodeId" ? resolvedTarget.nodeId : targetNodeId;
    const beforeVal = nodeId !== undefined ? beforeMemory.nodes.get(nodeId)?.attributes[expectation.attribute] : undefined;
    return expected !== undefined && beforeVal !== undefined && serializeCanonicalJson(beforeVal) === serializeCanonicalJson(expected);
  }
  return false;
}

function buildAfterObservationsWithDerived(
  afterMemory: WorkingMemoryState,
  afterInference: InferenceState | undefined
): readonly SymbolicObservation[] {
  if (afterInference === undefined || afterInference.derivedFacts.length === 0) return afterMemory.observations;
  return [
    ...afterMemory.observations,
    ...afterInference.derivedFacts.map((fact) => ({
      id: `derived:${fact.id}`, predicate: fact.predicate, args: [...fact.args], truth: fact.truth,
      stepIndex: afterMemory.stepIndex, observedAtMs: afterMemory.observedAtMs, evidenceGrade: fact.evidenceGrade, source: fact.ruleId
    }))
  ];
}

/**
 * Unlatches the most recently latched `sequence` prefix step without committing any newly
 * latched indices produced by the failed/rolled-back decision.
 */
export function unlatchPriorSequenceStep(
  previous: SymbolicRunTrackingState,
  _decision: SymbolicDecision
): SymbolicRunTrackingState {
  const prevLatched = previous.latchedStepIndices;
  if (prevLatched === undefined || prevLatched.size === 0) return previous;
  const nextLatched = new Set<number>(prevLatched);
  let maxIndex = -1;
  for (const idx of nextLatched) if (idx > maxIndex) maxIndex = idx;
  if (maxIndex >= 0) nextLatched.delete(maxIndex);
  return { ...previous, latchedStepIndices: nextLatched };
}

/**
 * Audits one post-act transition against the winning rule's `expect` clauses and `view_blocked`
 * dead-end signals using K3 truth values:
 * - `environment_fault` (unsettled view): never penalizes the rule or rolls back.
 * - `no_effect` / `logical_counterexample`: suppresses `(beforeStateSignature, ruleId, targetNodeId)`.
 * - `wrong_transition` / `view_blocked_dead_end` on a strictly `reversible` action (never `lasting`):
 *   runs bounded 1-hop undo (`<= 2` per `stateSignature`) when a safe `back` or `Escape` exists.
 */
export async function auditAndMaybeRollbackExecution(input: AuditExecutionInput): Promise<ExecutionAuditResult> {
  const keepAfter = (
    outcome: ExecutionAuditOutcome,
    extra: Partial<Omit<ExecutionAuditResult, "outcome" | "effectiveView" | "effectiveMemory" | "effectiveObservedAtMs">> = {}
  ): ExecutionAuditResult => ({
    outcome, failedExpectations: extra.failedExpectations ?? [], rolledBack: false,
    shouldUnlatchPriorSequenceStep: false, effectiveView: input.afterView,
    effectiveMemory: input.afterMemory, effectiveObservedAtMs: input.afterObservedAtMs, ...extra
  });

  const winner = input.proofTree.winner;
  if (input.isSafeProbe || !input.dispatchResult.ok || winner === undefined) return keepAfter("skipped");
  const rule = input.kb.rulesById.get(winner.ruleId);
  if (rule === undefined || rule.kind !== "transition") return keepAfter("skipped");

  if (!input.afterMemory.settled) {
    return keepAfter("environment_fault", {
      classification: classifyExecutionOutcome({ outcome: "transport_error", errorKind: "view_unsettled" }),
      reason: `Post-action view after "${winner.ruleId}" was unsettled; rule not penalized.`
    });
  }

  const stateChanged = input.afterMemory.stateSignature !== input.beforeMemory.stateSignature;
  const isStrictlyReversible = isActionStrictlyReversible({
    environment: input.environment, kb: input.kb, action: input.action, safety: input.safety,
    ...(input.targetNode !== undefined ? { targetNode: input.targetNode } : {}),
    ...(input.dispatchResult.lasting !== undefined ? { dispatchLasting: input.dispatchResult.lasting } : {})
  });
  const needsAfterInference = !input.skipInference && (rule.expect.some((e) => e.kind === "fact") || (stateChanged && isStrictlyReversible));
  const afterInference = needsAfterInference
    ? runStratifiedInference({
        kb: input.kb, workingMemory: input.afterMemory,
        ...(input.goal.inputBindings !== undefined ? { inputBindings: input.goal.inputBindings } : {})
      })
    : undefined;

  const sample: ObservedTransitionSample = {
    sampleId: `live:${String(input.beforeMemory.stepIndex)}:${winner.ruleId}`,
    contextKey: input.beforeMemory.context.screen ?? input.environment.id,
    beforeObservations: input.beforeMemory.observations, action: input.action,
    ...(input.targetNodeId !== undefined ? { targetNodeId: input.targetNodeId } : {}),
    ...(input.targetNode !== undefined ? { targetAttributes: input.targetNode.attributes } : {}),
    params: input.params, afterObservations: buildAfterObservationsWithDerived(input.afterMemory, afterInference),
    stateDiff: input.diff, outcome: "matched",
    ...(input.goal.inputBindings !== undefined ? { inputBindings: input.goal.inputBindings } : {}),
    observedAtMs: input.afterObservedAtMs
  };

  const failedExpectations: FailedExpectationCheck[] = [];
  for (const expectation of rule.expect) {
    if (isExpectedValueAlreadyPresentBefore(expectation, input.beforeMemory, winner.bindings, input.goal.inputBindings, input.targetNodeId)) continue;
    const check = checkSingleExpectation(expectation, sample, winner.bindings);
    if (!check.ok) failedExpectations.push({ expected: check.expected, observed: check.observed });
  }

  let isViewBlockedDeadEnd = false;
  if (
    stateChanged && isStrictlyReversible && afterInference !== undefined &&
    !ruleExpectsViewBlocked(rule) && !hasViewBlocked(input.beforeMemory, input.beforeInference) &&
    hasViewBlocked(input.afterMemory, afterInference)
  ) {
    const nextDecision = decideNextSymbolicStep({
      kb: input.kb, workingMemory: input.afterMemory, inferenceState: afterInference,
      goal: input.goal, history: input.history, dataReturned: input.dataReturned,
      trackingState: input.trackingState, nowMs: input.afterMemory.observedAtMs, environment: input.environment
    });
    if (nextDecision.status === "knowledge_gap" || nextDecision.status === "refuted") isViewBlockedDeadEnd = true;
  }

  if (!isViewBlockedDeadEnd && failedExpectations.length === 0) {
    return keepAfter("matched", { classification: classifyExecutionOutcome({ outcome: "matched" }) });
  }

  const classification = classifyExecutionOutcome({ outcome: "unexpected" });
  const envAction = Object.hasOwn(input.environment.actions, input.action) ? input.environment.actions[input.action] : undefined;
  const isNoEffect = !isViewBlockedDeadEnd && !stateChanged && input.dispatchResult.data === undefined && envAction?.returns !== "data" && envAction?.repeatable !== true;
  const outcome: ExecutionAuditOutcome = isViewBlockedDeadEnd ? "view_blocked_dead_end" : isNoEffect ? "no_effect" : stateChanged ? "wrong_transition" : "logical_counterexample";
  const suppressCandidateKey = buildSuppressedCandidateKey(input.beforeMemory.stateSignature, rule.id, input.targetNodeId);
  input.monitorState.suppressedCandidates.add(suppressCandidateKey);
  const reason = isViewBlockedDeadEnd
    ? `Rule "${rule.id}" transitioned into an unrecoverable view_blocked dead-end.`
    : `Rule "${rule.id}" failed expectation (${failedExpectations[0]?.expected ?? "unknown"} vs ${failedExpectations[0]?.observed ?? "unknown"}).`;

  const priorRollbacks = input.monitorState.rollbacksByState.get(input.beforeMemory.stateSignature) ?? 0;
  if (!isStrictlyReversible || !stateChanged || (outcome !== "wrong_transition" && outcome !== "view_blocked_dead_end") || priorRollbacks >= MAX_ROLLBACKS_PER_STATE) {
    return keepAfter(outcome, { classification, suppressCandidateKey, failedExpectations, reason });
  }

  const rollbackAction = selectSafeUndoAction(input.environment, input.kb, input.afterMemory, afterInference, isViewBlockedDeadEnd);
  if (rollbackAction === undefined) {
    return keepAfter(outcome, { classification, suppressCandidateKey, failedExpectations, reason });
  }

  const rollbackResult = await input.dispatch(rollbackAction);
  const rbView = environmentViewWithoutSecrets(rollbackResult.view !== undefined ? rollbackResult.view : await input.getView());
  const rbAtMs = input.nextObservedAtMs();
  const rbMemory = input.ingestView(rbView, input.afterMemory, rbAtMs);
  if (rollbackResult.ok) input.monitorState.rollbacksByState.set(input.beforeMemory.stateSignature, priorRollbacks + 1);
  return {
    outcome, classification, suppressCandidateKey, failedExpectations,
    rolledBack: rollbackResult.ok, shouldUnlatchPriorSequenceStep: rollbackResult.ok,
    rollbackAction, effectiveView: rbView, effectiveMemory: rbMemory, effectiveObservedAtMs: rbAtMs, reason
  };
}
