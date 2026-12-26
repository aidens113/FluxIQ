import type { ContrastiveProofTree } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { environmentActionNodeParams, environmentViewWithoutSecrets } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { groundAttributeText, type LexiconMatchContext } from "../grounding/index.ts";
import { runStratifiedInference, type InferenceState } from "../inference/index.ts";
import { getLayerRank } from "../knowledge-base/index.ts";
import { buildSafeProbeKey, type KnowledgeGapResolution } from "../knowledge-gap/index.ts";
import {
  buildExploratoryProgressSample, evaluateAndMaybeRollbackProbe, mergeActiveSubgoalForProbe, resolveGapWithDisclosureProbe,
  type ExploratoryProgressAssessment, type ExploratoryProgressSample, type SymbolicFluxNodeRunInputWithProgress
} from "./disclosure-probe.ts";
import {
  MAX_PINNED_NEW_VIEW_NODES,
  collectNewlyAddedViewRefs,
  computeEffectiveVisitedIds,
  resolveRepeatGuardFallback,
  resolveSortedResultsDegradeSkippingSuppressed
} from "./driver-repeat-fallback.ts";
import {
  advanceSymbolicTrackingState, buildNodeWsdContextMap, decideNextSymbolicStep,
  type ActionHistoryEntry, type SymbolicDecision, type SymbolicLookaheadRanker, type SymbolicRunTrackingState
} from "../planner/index.ts";
import {
  LOOKAHEAD_SCORING_WEIGHTS, planSymbolicLookahead,
  type CandidateLookaheadSummary, type LookaheadCandidateAction
} from "../planner/lookahead/index.ts";
import {
  CausalVariableTracker, computeStableStateSignature, computeViewStateDiff, createWorkingMemoryGroundingCache,
  ingestEnvironmentView, pruneViewToFocusCone, shouldWidenFocusCone,
  type FocusConeCompletenessMask, type WorkingMemoryGroundingCache, type WorkingMemoryState
} from "../working-memory/index.ts";
import { buildActionDispatchFailedOutcome, createEmptyInferenceState, isRecoverableReadOnlyDispatchFailure, runOfflineEngineGate } from "./dispatch-recovery.ts";
import { tryLocalSortFallback } from "./local-sort-fallback.ts";
import { authorizeSymbolicAction, createSymbolicActScope } from "./permission-gate.ts";
import { auditAndMaybeRollbackExecution, createExecutionMonitorState, unlatchPriorSequenceStep } from "./execution-monitor.ts";
import { createSymbolicRepeatGuard, type ProgressAwareSymbolicRepeatGuard } from "./repeat-guard.ts";
import type {
  SymbolicFluxNodeDriver, SymbolicFluxNodeDriverDefaults, SymbolicFluxNodeRunInput,
  SymbolicFluxNodeRunOutcome, SymbolicFluxNodeTraceRecording, SymbolicRunPath
} from "./types.ts";

export type { ExploratoryProgressAssessment, ExploratoryProgressSample, SymbolicFluxNodeRunInputWithProgress };

const DETERMINISTIC_CLOCK_TICK_MS = 1000;
const DRIVER_LOOKAHEAD_BUDGET = { maxDepth: 3, maxExpansions: 32, timeBudgetMs: 15 } as const;
const EMPTY_PRUNED_IDS: readonly string[] = Object.freeze([]);
const fullFocusMask = (nodeCount: number): FocusConeCompletenessMask => ({
  pruned: false, mode: "full", originalNodeCount: nodeCount, retainedNodeCount: nodeCount,
  prunedNodeCount: 0, prunedAncestorIds: EMPTY_PRUNED_IDS, hasOmittedInteractiveNodes: false, reductionRatio: 0
});

const readObservedTimestamp = (clock: (() => number) | undefined, sequence: number): number =>
  clock !== undefined ? clock() : sequence * DETERMINISTIC_CLOCK_TICK_MS;

function findNodeIdByRef(memory: WorkingMemoryState, ref: string): string | undefined {
  for (const nodeId of memory.nodes.keys()) {
    if (memory.resolveRef(nodeId) === ref) return nodeId;
  }
  return undefined;
}

function lookaheadBucket(summary: CandidateLookaheadSummary): number {
  if (!summary.blockedBySafety && summary.projected && !summary.containsLasting && summary.goalTruth === "true") return 0;
  if (summary.goalTruth === "false") return 3;
  return summary.containsLasting ? 2 : 1;
}

const rankCandidatesWithLookahead: SymbolicLookaheadRanker = (params) => {
  const { candidates, kb, factIndex, derivedFactsByPredicate, inputBindings, isAtomComplete, activeGoal, unsatisfiedGoalClauses, environment, allowLasting, blockLasting } = params;
  if (candidates.length < 2) return undefined;
  const topLayerRank = getLayerRank(candidates[0]!.layer);
  const lookaheadCandidates: LookaheadCandidateAction[] = [];
  const keyToOrigIndex = new Map<string, number>();
  for (let i = 0; i < candidates.length; i += 1) {
    const c = candidates[i]!;
    if (c.ruleKind !== "transition" || getLayerRank(c.layer) !== topLayerRank) continue;
    const rule = kb.rulesById.get(c.ruleId);
    if (rule === undefined || rule.kind !== "transition") continue;
    lookaheadCandidates.push({ rule, bindings: c.bindings, actionKey: c.actionKey, baseScore: c.baseScore, ...(c.targetNodeId !== undefined ? { targetNodeId: c.targetNodeId } : {}), safety: c.safety, params: c.params });
    keyToOrigIndex.set(`${c.ruleId}\u0000${c.actionKey}`, i);
  }
  if (lookaheadCandidates.length < 2) return undefined;
  const result = planSymbolicLookahead({
    factIndex, goal: activeGoal,
    ...(activeGoal.kind !== "achieve_facts" && unsatisfiedGoalClauses.length > 0 ? { goalAtoms: unsatisfiedGoalClauses } : {}),
    candidates: lookaheadCandidates, derivedFactsByPredicate, inputBindings,
    ...(isAtomComplete !== undefined ? { isAtomComplete } : {}), ...(environment !== undefined ? { environment } : {}),
    allowLasting, blockLasting, enableInfoGainBonus: false, budget: DRIVER_LOOKAHEAD_BUDGET
  });
  if (result.status !== "selected" || result.perCandidateLookaheadScore.length < 2) return undefined;
  const summaryByOrig = new Map<number, CandidateLookaheadSummary>();
  for (const s of result.perCandidateLookaheadScore) {
    const origIdx = keyToOrigIndex.get(`${s.ruleId}\u0000${s.actionKey}`);
    if (origIdx !== undefined) summaryByOrig.set(origIdx, s);
  }
  const isSafeGoal = (idx: number): boolean => {
    const s = summaryByOrig.get(idx);
    return s !== undefined && !s.blockedBySafety && s.projected && !s.containsLasting && s.goalTruth === "true";
  };
  const compareProjected = (li: number, ri: number): number => {
    const ls = summaryByOrig.get(li)!;
    const rs = summaryByOrig.get(ri)!;
    const lb = lookaheadBucket(ls);
    const rb = lookaheadBucket(rs);
    if (lb !== rb) return lb - rb;
    if ((lb === 1 || lb === 2) && ls.remainingGoalAtoms !== rs.remainingGoalAtoms) return ls.remainingGoalAtoms - rs.remainingGoalAtoms;
    if (lb === 0 && Math.abs(rs.lookaheadScore - ls.lookaheadScore) > LOOKAHEAD_SCORING_WEIGHTS.scoreEpsilon) return rs.lookaheadScore - ls.lookaheadScore;
    return li - ri;
  };
  const topIndices = [...keyToOrigIndex.values()].sort((a, b) => a - b);
  const indices = candidates.map((_, idx) => idx);
  if (topIndices.some(isSafeGoal) && topIndices.some((idx) => summaryByOrig.get(idx)?.blockedBySafety === true)) {
    const merged = [...topIndices.filter(isSafeGoal).sort(compareProjected), ...topIndices.filter((idx) => !isSafeGoal(idx))];
    topIndices.forEach((slot, k) => { indices[slot] = merged[k]!; });
  } else {
    const movable = topIndices.filter((idx) => {
      const s = summaryByOrig.get(idx);
      return s !== undefined && !s.blockedBySafety && s.projected;
    });
    if (movable.length < 2) return undefined;
    const sorted = [...movable].sort(compareProjected);
    movable.forEach((slot, k) => { indices[slot] = sorted[k]!; });
  }
  return indices.some((idx, pos) => idx !== pos) ? indices : undefined;
};

function ingestSanitizedView(params: {
  readonly input: SymbolicFluxNodeRunInput; readonly view: EnvironmentView; readonly previous?: WorkingMemoryState;
  readonly viewSequence: number; readonly observedAtMs: number; readonly dataReturned?: JsonValue; readonly groundingCache: WorkingMemoryGroundingCache;
}): WorkingMemoryState {
  const { input, view, previous, viewSequence, observedAtMs, dataReturned, groundingCache } = params;
  const hasLexicon = input.kb.lexicon.length > 0;
  const hasRules = input.kb.factRules.length > 0 || input.kb.transitionRules.length > 0 || input.kb.methodRules.length > 0;
  const skipGroundingForCustomDecider = !hasLexicon && !hasRules && input.decideStep !== undefined;
  const nodeWsdContexts = hasLexicon ? buildNodeWsdContextMap(input.environment, view, input.kb.lexicon) : undefined;
  return ingestEnvironmentView({
    environment: input.environment, view, ...(previous !== undefined ? { previous } : {}),
    lexicon: input.kb.lexicon, groundingCache,
    ...(skipGroundingForCustomDecider ? {} : {
      groundText: (groundInput) => {
        const base = nodeWsdContexts?.get(groundInput.nodeId);
        const wsdContext: LexiconMatchContext | undefined = nodeWsdContexts !== undefined
          ? { ...(base?.role !== undefined ? { role: base.role } : {}), ...(base !== undefined && base.offeredActions.length > 0 ? { offeredActions: base.offeredActions } : {}), coOccurringConcepts: [groundInput.attribute, ...(base?.coOccurringConcepts ?? [])] }
          : undefined;
        return groundAttributeText({ nodeId: groundInput.nodeId, attribute: groundInput.attribute, text: groundInput.text, lexicon: groundInput.lexicon ?? input.kb.lexicon, stepIndex: groundInput.stepIndex, observedAtMs: groundInput.observedAtMs, ...(wsdContext !== undefined ? { wsdContext } : {}) });
      }
    }),
    viewSequence, observedAtMs, ...(dataReturned !== undefined ? { dataReturned } : {})
  });
}

function pruneAndIngestView(params: {
  readonly input: SymbolicFluxNodeRunInput; readonly view: EnvironmentView; readonly previous?: WorkingMemoryState;
  readonly prevRawMemory?: WorkingMemoryState; readonly viewSequence: number; readonly observedAtMs: number;
  readonly dataReturned?: JsonValue; readonly groundingCache: WorkingMemoryGroundingCache; readonly recordingsEnabled: boolean;
  readonly pinnedNodeIds?: readonly string[]; readonly forceFull: boolean;
}): { readonly memory: WorkingMemoryState; readonly mask: FocusConeCompletenessMask; readonly rawMemory: WorkingMemoryState } {
  const { input, view, previous, prevRawMemory, viewSequence, observedAtMs, dataReturned, groundingCache, recordingsEnabled, pinnedNodeIds, forceFull } = params;
  const pruned = forceFull
    ? { view, mask: fullFocusMask(previous?.nodes.size ?? 0) }
    : pruneViewToFocusCone(view, { goal: input.goal, ...(pinnedNodeIds !== undefined && pinnedNodeIds.length > 0 ? { pinnedNodeIds } : {}) });
  const memory = ingestSanitizedView({ input, view: pruned.view, ...(previous !== undefined ? { previous } : {}), viewSequence, observedAtMs, groundingCache, ...(dataReturned !== undefined ? { dataReturned } : {}) });
  const rawMemory = recordingsEnabled && pruned.mask.pruned
    ? ingestEnvironmentView({ environment: input.environment, view, ...(prevRawMemory !== undefined ? { previous: prevRawMemory } : {}), lexicon: [], viewSequence, observedAtMs })
    : memory;
  return { memory, mask: pruned.mask, rawMemory };
}

function computeStepInference(input: SymbolicFluxNodeRunInput, workingMemory: WorkingMemoryState): InferenceState {
  if (input.decideStep !== undefined && input.kb.rulesById.size === 0) return createEmptyInferenceState(input.kb, workingMemory, input.goal.inputBindings);
  return runStratifiedInference({ kb: input.kb, workingMemory, activeGoalKind: input.goal.kind, ...(input.goal.inputBindings !== undefined ? { inputBindings: input.goal.inputBindings } : {}) });
}

function runStepDecision(params: {
  readonly input: SymbolicFluxNodeRunInput; readonly workingMemory: WorkingMemoryState; readonly inferenceState: InferenceState;
  readonly history: readonly ActionHistoryEntry[]; readonly dataReturned: readonly JsonValue[];
  readonly trackingState: SymbolicRunTrackingState; readonly suppressed: ReadonlySet<string>; readonly allowLocalSortFallback?: boolean;
}): SymbolicDecision {
  const { input, workingMemory, inferenceState, history, dataReturned, trackingState, suppressed, allowLocalSortFallback } = params;
  const stepInput = {
    kb: input.kb, workingMemory, inferenceState, goal: input.goal, history, dataReturned, trackingState,
    ...(suppressed.size > 0 ? { suppressedActionKeys: suppressed } : {}),
    runState: {
      ...(trackingState.latchedStepIndices !== undefined ? { latchedStepIndices: trackingState.latchedStepIndices } : {}),
      ...(trackingState.batchesRead !== undefined ? { batchesRead: trackingState.batchesRead } : {}),
      ...(trackingState.visitedItemIds !== undefined ? { visitedItemIds: trackingState.visitedItemIds } : {}),
      ...(trackingState.forEachResults !== undefined ? { forEachResults: trackingState.forEachResults } : {})
    },
    nowMs: workingMemory.observedAtMs, environment: input.environment
  };
  return input.decideStep !== undefined
    ? input.decideStep(stepInput)
    : decideNextSymbolicStep(stepInput, rankCandidatesWithLookahead, allowLocalSortFallback === true ? { allowLocalSortFallback: true } : undefined);
}

/**
 * Executes a FluxNode run through the deterministic symbolic Connections Engine:
 * 1. Replay fast path (skips offline engine ONLY on clean replay with nothing to repair).
 * 2. Symbolic solve loop with grounding, stratified inference, repeat-policy guard,
 *    fail-closed lasting-act permission + anti-double-act gate, and secret-free recording capture.
 * 3. Mandatory Offline Engine gate whenever exploration/repair ran and `offlineEngine !== false`.
 */
export async function runSymbolicFluxNode(
  input: SymbolicFluxNodeRunInputWithProgress
): Promise<SymbolicFluxNodeRunOutcome> {
  let path: SymbolicRunPath = "explored";

  if (input.savedReplay !== undefined) {
    const replayResult = await input.savedReplay.replay();
    if (replayResult.ok && replayResult.needsRepair !== true) {
      return {
        status: "achieved", endingCode: "achieved", path: "replayed",
        reasoningDecisions: 0, llmCalls: 0, teacherCalls: 0, teacherResolutions: 0,
        recordings: [], proofTrees: [],
        dataReturned: replayResult.dataReturned !== undefined ? [...replayResult.dataReturned] : [],
        offline: { status: "skipped_clean_replay", reason: "Saved replay succeeded cleanly with nothing to repair." },
        ...(replayResult.finalView !== undefined ? { finalView: environmentViewWithoutSecrets(replayResult.finalView) } : {})
      };
    }
    path = "repaired";
  }

  const recordingsEnabled = input.options?.recordings !== false;
  const offlineEngineEnabled = input.options?.offlineEngine !== false;
  const repeatGuard = (input.repeatGuard ??
    createSymbolicRepeatGuard(input.repeatGuardConfig)) as ProgressAwareSymbolicRepeatGuard;
  const actScope = input.actScope ?? createSymbolicActScope();

  const recordings: SymbolicFluxNodeTraceRecording[] = [];
  const proofTrees: ContrastiveProofTree[] = [];
  const plannerHistory: ActionHistoryEntry[] = [];
  const dataReturned: JsonValue[] = [];
  const triedProbeKeys = new Set<string>();
  const triedSortDisclosureNodeIds = new Set<string>();
  const executionMonitor = createExecutionMonitorState();
  const causalTracker = new CausalVariableTracker();
  let trackingState: SymbolicRunTrackingState = {};
  let allowLocalSortFallback = false;
  let reasoningDecisions = 0;
  let llmCalls = 0;
  let teacherCalls = 0;
  let teacherResolutions = 0;
  let consecutiveNoProgressProbes = 0;
  let lastStepWasSafeProbe = false;
  let lastProbeChangedState = false;
  let lastDisclosureNodeId: string | undefined;
  let recoverableDispatchFailures = 0;
  let pendingRecoverableDispatchFailureReason: string | undefined;

  const groundingCache = createWorkingMemoryGroundingCache();
  let currentView = environmentViewWithoutSecrets(await input.getView());
  let lastCommittedMemory: WorkingMemoryState | undefined;
  let lastCommittedDataReturned: JsonValue | undefined;
  let forceFullNextStep = false;
  const initial = pruneAndIngestView({
    input, view: currentView, viewSequence: 0, observedAtMs: readObservedTimestamp(input.clock, 0),
    groundingCache, recordingsEnabled, forceFull: false
  });
  let currentMemory = initial.memory;
  let currentMask = initial.mask;
  let currentRawMemory = initial.rawMemory;

  const widenCurrentMemoryToFull = (stepIndex: number): void => {
    currentMemory = ingestSanitizedView({
      input, view: currentView, ...(lastCommittedMemory !== undefined ? { previous: lastCommittedMemory } : {}),
      viewSequence: stepIndex, observedAtMs: currentMemory.observedAtMs, groundingCache,
      ...(lastCommittedDataReturned !== undefined ? { dataReturned: lastCommittedDataReturned } : {})
    });
    currentMask = fullFocusMask(currentMemory.nodes.size);
    currentRawMemory = currentMemory;
  };

  const finishAchieved = async (): Promise<SymbolicFluxNodeRunOutcome> => {
    const offline = await runOfflineEngineGate(input, recordings, recordingsEnabled, offlineEngineEnabled);
    if (offline.status === "failed") {
      return { status: "failed", endingCode: "offline_engine_failed", path, reasoningDecisions, llmCalls, teacherCalls, teacherResolutions, recordings, proofTrees, dataReturned, offline, reason: offline.reason, finalView: currentView };
    }
    if (input.onSaveRecording !== undefined && recordings.length > 0) await input.onSaveRecording(recordings);
    return { status: "achieved", endingCode: "achieved", path, reasoningDecisions, llmCalls, teacherCalls, teacherResolutions, recordings, proofTrees, dataReturned, offline, finalView: currentView, ...(trackingState.sourceDataEndIndex !== undefined ? { sourceDataEndIndex: trackingState.sourceDataEndIndex } : {}) };
  };

  while (true) {
    const stepIndex = currentMemory.stepIndex;
    let inferenceState = computeStepInference(input, currentMemory);
    let decision = runStepDecision({ input, workingMemory: currentMemory, inferenceState, history: plannerHistory, dataReturned, trackingState, suppressed: executionMonitor.suppressedCandidates, allowLocalSortFallback });
    reasoningDecisions += 1;
    const decisionTargetUnresolved =
      decision.action?.targetNodeId !== undefined &&
      currentMemory.resolveRef(decision.action.targetNodeId) === undefined;
    if (shouldWidenFocusCone(currentMask, {
      knowledgeGap: decision.status === "knowledge_gap",
      zeroCandidates: decision.status !== "achieved" && decision.status !== "refuted" && decision.action === undefined,
      extractionRefuted: decision.status === "refuted"
    }) || (currentMask.pruned && decisionTargetUnresolved)) {
      widenCurrentMemoryToFull(stepIndex);
      inferenceState = computeStepInference(input, currentMemory);
      decision = runStepDecision({ input, workingMemory: currentMemory, inferenceState, history: plannerHistory, dataReturned, trackingState, suppressed: executionMonitor.suppressedCandidates, allowLocalSortFallback });
      reasoningDecisions += 1;
    }
    proofTrees.push(decision.proofTree);

    if (decision.status === "achieved") {
      consecutiveNoProgressProbes = 0;
      lastStepWasSafeProbe = false;
      return await finishAchieved();
    }

    if (decision.status === "refuted") {
      return { status: "failed", endingCode: "goal_refuted", path, reasoningDecisions, llmCalls, teacherCalls, teacherResolutions, recordings, proofTrees, dataReturned, offline: { status: "skipped_run_incomplete", reason: "Goal was refuted before completion." }, reason: decision.goalEvaluation.details, finalView: currentView };
    }

    const nextNoProgressProbes = lastStepWasSafeProbe
      ? (lastProbeChangedState ? 0 : consecutiveNoProgressProbes + 1)
      : consecutiveNoProgressProbes;
    if (decision.status === "knowledge_gap" && lastStepWasSafeProbe) {
      consecutiveNoProgressProbes = nextNoProgressProbes;
      lastStepWasSafeProbe = false;
    }

    let chosen = decision.action;
    let isSafeProbe = false;
    let isDisclosureProbe = false;
    let probeKind: "disclosure" | "keyboard" | "passive" = "passive";
    let activeProbeGoal = input.goal;
    let activeGapResolution: KnowledgeGapResolution | undefined;
    if (decision.status === "knowledge_gap" || chosen === undefined) {
      if (pendingRecoverableDispatchFailureReason !== undefined) {
        return buildActionDispatchFailedOutcome({
          path, reasoningDecisions, llmCalls, teacherCalls, teacherResolutions, recordings,
          proofTrees, dataReturned, reason: pendingRecoverableDispatchFailureReason, finalView: currentView
        });
      }

      const localSortAchieved = tryLocalSortFallback({ input, decision, workingMemory: currentMemory, inferenceState, dataReturned, history: plannerHistory, trackingState, suppressed: executionMonitor.suppressedCandidates });
      if (localSortAchieved !== undefined) {
        proofTrees[proofTrees.length - 1] = localSortAchieved.proofTree;
        return await finishAchieved();
      }

      const sortDegrade = resolveSortedResultsDegradeSkippingSuppressed({
        input, decision, workingMemory: currentMemory, inferenceState, history: plannerHistory,
        trackingState, suppressed: executionMonitor.suppressedCandidates, triedProbeKeys,
        triedSortDisclosureNodeIds, consecutiveNoProgressProbes: nextNoProgressProbes
      });
      if (sortDegrade.status === "degrade") {
        trackingState = { ...trackingState, latchedStepIndices: sortDegrade.latchedStepIndices };
        if (sortDegrade.allowLocalSortFallback) allowLocalSortFallback = true;
        consecutiveNoProgressProbes = 0;
        lastStepWasSafeProbe = false;
        continue;
      }

      if (sortDegrade.status !== "probe" && decision.gap === undefined) {
        return {
          status: "knowledge_gap", endingCode: decision.cycleDetected === true ? "cycle_detected" : "knowledge_gap", path,
          reasoningDecisions, llmCalls, teacherCalls, teacherResolutions, recordings, proofTrees, dataReturned,
          offline: { status: "skipped_run_incomplete", reason: "Run paused at KnowledgeGap before goal completion." },
          ...(decision.cycleDetected === true ? { cycleDetected: true } : {}), finalView: currentView
        };
      }

      activeProbeGoal = mergeActiveSubgoalForProbe(input.goal, decision.goalEvaluation.activeSubgoal);
      let gapResolution: KnowledgeGapResolution;
      if (sortDegrade.status === "probe") {
        gapResolution = sortDegrade.resolution;
        isDisclosureProbe = true;
        probeKind = "disclosure";
        triedSortDisclosureNodeIds.add(sortDegrade.targetNodeId);
      } else {
        const gapOut = await resolveGapWithDisclosureProbe({
          gap: decision.gap!, environment: input.environment, workingMemory: currentMemory, inferenceState, goal: activeProbeGoal,
          ...(input.gapRecordings !== undefined ? { recordings: input.gapRecordings } : {}), triedProbeKeys,
          previousDisclosureNodeId: lastDisclosureNodeId, teacherOnGap: input.options?.teacherOnGap ?? "auto",
          ...(input.teacherPort !== undefined ? { teacherPort: input.teacherPort } : {}),
          proofTree: decision.proofTree, consecutiveNoProgressProbes
        });
        gapResolution = gapOut.resolution;
        isDisclosureProbe = gapOut.isDisclosureProbe;
        if (gapOut.probeKind !== undefined) probeKind = gapOut.probeKind;
      }
      activeGapResolution = gapResolution;
      if (input.onGapResolution !== undefined) {
        await input.onGapResolution(gapResolution);
      }

      if (gapResolution.status === "waiting_for_person") {
        if (gapResolution.teacherAttempted) {
          llmCalls += 1;
          teacherCalls += 1;
        }
        const pauseReason = gapResolution.question.prompt
          ? `${gapResolution.question.prompt} (${gapResolution.question.reasonForPause})`
          : gapResolution.question.reasonForPause;
        return {
          status: "waiting_for_person", endingCode: decision.cycleDetected === true ? "cycle_detected" : "waiting_for_person", path,
          reasoningDecisions, llmCalls, teacherCalls, teacherResolutions, recordings, proofTrees, dataReturned,
          offline: { status: "skipped_run_incomplete", reason: "Run paused at KnowledgeGap waiting for person guidance." },
          ...(decision.gap !== undefined ? { gap: decision.gap } : {}), ...(decision.cycleDetected === true ? { cycleDetected: true } : {}), reason: pauseReason, finalView: currentView
        };
      }

      if (gapResolution.source === "safe_probe") {
        isSafeProbe = true;
        triedProbeKeys.add(gapResolution.probeKey);
      } else if (gapResolution.source === "teacher") {
        llmCalls += 1;
        teacherCalls += 1;
        teacherResolutions += 1;
      }
      chosen = {
        action: gapResolution.action, ...(gapResolution.targetNodeId !== undefined ? { targetNodeId: gapResolution.targetNodeId } : {}),
        params: gapResolution.params, safety: gapResolution.safety, requiresPermission: gapResolution.safety === "lasting", actionKey: gapResolution.actionKey
      };
    }

    let effectiveVisitedIds = computeEffectiveVisitedIds(trackingState, decision);
    const currentStableSig = computeStableStateSignature(currentMemory, causalTracker);
    const repeatVerdict = repeatGuard.check({
      environment: input.environment, action: chosen.action,
      ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}),
      params: chosen.params, stateSignature: currentStableSig,
      ...(effectiveVisitedIds !== undefined ? { visitedItemIds: effectiveVisitedIds } : {}),
      ...(decision.forEachAction === "return_to_source" ? { isDrillDownReturn: true } : {})
    });
    if (!repeatVerdict.allowed) {
      const fallback = await resolveRepeatGuardFallback({
        input, currentMemory, currentStableSig, inferenceState, dataReturned, history: plannerHistory, trackingState,
        baseSuppressed: executionMonitor.suppressedCandidates, triedProbeKeys, triedSortDisclosureNodeIds,
        lastDisclosureNodeId, consecutiveNoProgressProbes: nextNoProgressProbes, repeatGuard,
        runStepDecision: (suppressed) => runStepDecision({ input, workingMemory: currentMemory, inferenceState, history: plannerHistory, dataReturned, trackingState, suppressed, allowLocalSortFallback }),
        initialDecision: decision, initialChosen: chosen, initialIsSafeProbe: isSafeProbe,
        initialIsDisclosureProbe: isDisclosureProbe, initialProbeKind: probeKind,
        initialActiveProbeGoal: activeProbeGoal, initialGapResolution: activeGapResolution,
        initialRefusal: repeatVerdict
      });
      reasoningDecisions += fallback.extraReasoningDecisions;
      for (const key of fallback.suppressedCycleKeys) executionMonitor.suppressedCandidates.add(key);
      if (!fallback.resolved) {
        return {
          status: "failed", endingCode: fallback.refusal.code, path,
          reasoningDecisions, llmCalls, teacherCalls, teacherResolutions, recordings, proofTrees, dataReturned,
          offline: { status: "skipped_run_incomplete", reason: "Run stopped by repeat-policy guard before dispatch." },
          reason: fallback.refusal.reason, repeatGuardRefusal: fallback.refusal, finalView: currentView
        };
      }
      if (fallback.outcome === "achieved") {
        proofTrees[proofTrees.length - 1] = fallback.decision.proofTree;
        return await finishAchieved();
      }
      if (fallback.outcome === "degrade") {
        trackingState = { ...trackingState, latchedStepIndices: fallback.latchedStepIndices };
        if (fallback.allowLocalSortFallback) allowLocalSortFallback = true;
        consecutiveNoProgressProbes = 0;
        lastStepWasSafeProbe = false;
        continue;
      }
      decision = fallback.decision;
      chosen = fallback.chosen;
      isSafeProbe = fallback.isSafeProbe;
      isDisclosureProbe = fallback.isDisclosureProbe;
      probeKind = fallback.probeKind;
      activeProbeGoal = fallback.activeProbeGoal;
      effectiveVisitedIds = fallback.effectiveVisitedIds;
      proofTrees[proofTrees.length - 1] = decision.proofTree;
      if (fallback.usedGapFallback && fallback.gapResolution !== undefined && input.onGapResolution !== undefined) {
        await input.onGapResolution(fallback.gapResolution);
      }
    }
    if (!isSafeProbe) {
      consecutiveNoProgressProbes = 0;
      lastStepWasSafeProbe = false;
      lastDisclosureNodeId = undefined;
      pendingRecoverableDispatchFailureReason = undefined;
    } else if (!repeatVerdict.allowed) {
      consecutiveNoProgressProbes = nextNoProgressProbes;
      lastStepWasSafeProbe = false;
    }

    if (chosen.targetNodeId !== undefined && currentMemory.resolveRef(chosen.targetNodeId) === undefined && currentMask.pruned) {
      widenCurrentMemoryToFull(stepIndex);
      continue;
    }

    const targetNode =
      chosen.targetNodeId !== undefined ? currentMemory.nodes.get(chosen.targetNodeId) : undefined;
    const permission = await authorizeSymbolicAction({
      environment: input.environment, action: chosen.action,
      ...(targetNode !== undefined ? { targetNode } : {}), ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}),
      params: chosen.params, safety: chosen.safety, actScope,
      ...(input.onLastingPermission !== undefined ? { onLastingPermission: input.onLastingPermission } : {})
    });

    if (!permission.allowed) {
      return {
        status: permission.status, endingCode: permission.endingCode, path,
        reasoningDecisions, llmCalls, teacherCalls, teacherResolutions, recordings, proofTrees, dataReturned,
        offline: { status: "skipped_run_incomplete", reason: "Run paused/refused by lasting-action permission gate before dispatch." },
        reason: permission.reason, permissionRefusal: permission, finalView: currentView
      };
    }

    const dispatchParams: JsonObject = { ...chosen.params };
    const preDispatchActionDef = Object.hasOwn(input.environment.actions, chosen.action)
      ? input.environment.actions[chosen.action]
      : undefined;
    let targetRef: string | undefined;
    if (chosen.targetNodeId !== undefined) {
      targetRef = currentMemory.resolveRef(chosen.targetNodeId);
      if (targetRef === undefined) {
        return { status: "failed", endingCode: "target_ref_unresolved", path, reasoningDecisions, llmCalls, teacherCalls, teacherResolutions, recordings, proofTrees, dataReturned, offline: { status: "skipped_run_incomplete", reason: "Could not resolve private target ref from working memory." }, reason: `Target node "${chosen.targetNodeId}" has no resolvable environment ref.`, finalView: currentView };
      }
      const nodeParamKey = preDispatchActionDef !== undefined ? (environmentActionNodeParams(preDispatchActionDef)[0] ?? "target") : "target";
      dispatchParams[nodeParamKey] = targetRef;
    } else if (preDispatchActionDef !== undefined && Object.keys(dispatchParams).length === 0 && (preDispatchActionDef.offeredOn === "shown" || environmentActionNodeParams(preDispatchActionDef).length > 0)) {
      return { status: "failed", endingCode: "target_ref_unresolved", path, reasoningDecisions, llmCalls, teacherCalls, teacherResolutions, recordings, proofTrees, dataReturned, offline: { status: "skipped_run_incomplete", reason: "Refused dispatching a node-targeted action without targetNodeId or params." }, reason: `Refused to dispatch node-targeted action "${chosen.action}" with empty params and no targetNodeId.`, finalView: currentView };
    }

    if (permission.isLasting) actScope.markSent(permission.actKey);
    const dispatchResult = await input.dispatch({ action: chosen.action, params: dispatchParams, ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}), ...(targetRef !== undefined ? { targetRef } : {}), safety: chosen.safety });
    const isRecoverableReadOnlyFailure = !dispatchResult.ok && isRecoverableReadOnlyDispatchFailure({ safety: chosen.safety, isSafeProbe, error: dispatchResult.error, priorRecoverableFailures: recoverableDispatchFailures });
    const nextView = environmentViewWithoutSecrets(dispatchResult.view !== undefined ? dispatchResult.view : await input.getView());
    const recordedAtMs = readObservedTimestamp(input.clock, stepIndex + 1);
    const nextDataReturned = !isSafeProbe && !isRecoverableReadOnlyFailure && dispatchResult.data !== undefined ? dispatchResult.data : undefined;
    const pinnedNodeIds: string[] = [];
    if (!forceFullNextStep) {
      if (targetRef !== undefined) pinnedNodeIds.push(targetRef);
      for (const ref of collectNewlyAddedViewRefs(currentView, nextView, MAX_PINNED_NEW_VIEW_NODES)) {
        if (ref !== targetRef) pinnedNodeIds.push(ref);
      }
    }
    const nextIngested = pruneAndIngestView({
      input, view: nextView, previous: currentMemory, prevRawMemory: currentRawMemory,
      viewSequence: stepIndex + 1, observedAtMs: recordedAtMs, groundingCache, recordingsEnabled,
      ...(nextDataReturned !== undefined ? { dataReturned: nextDataReturned } : {}),
      ...(pinnedNodeIds.length > 0 ? { pinnedNodeIds } : {}), forceFull: forceFullNextStep
    });
    forceFullNextStep = false;
    let nextMemory = nextIngested.memory;
    let nextMask = nextIngested.mask;
    let nextRawMemory = nextIngested.rawMemory;

    if (decision.forEachAction !== "open_next_item" && decision.forEachAction !== "return_to_source") {
      causalTracker.observeTransition(currentMemory, nextMemory, { actionId: chosen.action, ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}), safety: chosen.safety, stepIndex });
    }
    let stableBeforeSig = computeStableStateSignature(currentMemory, causalTracker);
    let stableAfterSig = computeStableStateSignature(nextMemory, causalTracker);
    let stableStateChanged = stableAfterSig !== stableBeforeSig;
    const stateChanged = nextRawMemory.stateSignature !== currentRawMemory.stateSignature;
    let probeProgress: ExploratoryProgressAssessment | undefined;
    if (isSafeProbe && dispatchResult.ok && !isRecoverableReadOnlyFailure) {
      const evaluated = await evaluateAndMaybeRollbackProbe({
        environment: input.environment, kb: input.kb, skipInference: input.decideStep !== undefined && input.kb.rulesById.size === 0,
        beforeMemory: currentMemory, afterMemory: nextMemory, afterView: nextView, afterObservedAtMs: recordedAtMs,
        beforeInference: inferenceState, goal: activeProbeGoal, ...(input.goal.inputBindings !== undefined ? { rootInputBindings: input.goal.inputBindings } : {}),
        probeAction: chosen.action, probeParams: chosen.params, isDisclosureProbe, dispatch: input.dispatch, getView: input.getView,
        ingestView: (view, previous, observedAtMs) => ingestSanitizedView({ input, view, previous, viewSequence: previous.stepIndex + 1, observedAtMs, groundingCache }),
        nextObservedAtMs: () => readObservedTimestamp(input.clock, stepIndex + 2)
      });
      probeProgress = evaluated.progress;
      if (evaluated.rolledBack) {
        const activeGoalId = decision.proofTree.goalId ?? input.goal.id ?? input.goal.kind;
        repeatGuard.record({ stepIndex, action: chosen.action, ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}), params: chosen.params, beforeStateSignature: stableBeforeSig, afterStateSignature: stableBeforeSig, ...(effectiveVisitedIds !== undefined ? { visitedItemIds: effectiveVisitedIds } : {}) });
        plannerHistory.push({ stepIndex, stateSignature: stableBeforeSig, goalId: activeGoalId, actionKey: chosen.actionKey, action: chosen.action, ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}) });
        currentView = evaluated.effectiveView;
        currentMemory = evaluated.effectiveMemory;
        currentMask = fullFocusMask(currentMemory.nodes.size);
        currentRawMemory = currentMemory;
        lastCommittedMemory = nextMemory;
        lastCommittedDataReturned = undefined;
        lastStepWasSafeProbe = true;
        lastProbeChangedState = false;
        continue;
      }
    }
    if (isRecoverableReadOnlyFailure) {
      recoverableDispatchFailures += 1;
      pendingRecoverableDispatchFailureReason = dispatchResult.error ?? `Dispatch of "${chosen.action}" failed.`;
      const repeatBase = { stepIndex, action: chosen.action, ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}), params: chosen.params, ...(effectiveVisitedIds !== undefined ? { visitedItemIds: effectiveVisitedIds } : {}) };
      repeatGuard.record({ ...repeatBase, beforeStateSignature: stableBeforeSig, afterStateSignature: stableAfterSig });
      const activeGoalId = decision.proofTree.goalId ?? input.goal.id ?? input.goal.kind;
      const historyBase = { stepIndex, goalId: activeGoalId, actionKey: chosen.actionKey, action: chosen.action, ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}) };
      plannerHistory.push({ ...historyBase, stateSignature: stableBeforeSig });
      if (stableStateChanged) {
        if (recordingsEnabled) {
          const recoveredDiff = computeViewStateDiff(currentRawMemory, nextRawMemory, dispatchResult.data, { actionId: chosen.action, ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}), recordedAtMs });
          recordings.push({
            stepIndex: recordings.length, beforeView: currentView, afterView: nextView,
            beforeStateSignature: currentRawMemory.stateSignature, afterStateSignature: nextRawMemory.stateSignature, diff: recoveredDiff,
            action: { action: chosen.action, ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}), ...(targetNode !== undefined ? { targetNodeAttributes: targetNode.attributes } : {}), params: chosen.params, safety: chosen.safety, actionKey: chosen.actionKey },
            dispatchResult: { ok: dispatchResult.ok, ...(dispatchResult.data !== undefined ? { data: dispatchResult.data } : {}), ...(dispatchResult.error !== undefined ? { error: dispatchResult.error } : {}), ...(dispatchResult.lasting !== undefined ? { lasting: dispatchResult.lasting } : {}) },
            proofTree: decision.proofTree, recordedAtMs
          });
        }
        plannerHistory.push({ ...historyBase, stateSignature: stableAfterSig });
        repeatGuard.record({ ...repeatBase, beforeStateSignature: stableAfterSig, afterStateSignature: stableAfterSig });
        lastCommittedMemory = currentMemory;
        lastCommittedDataReturned = undefined;
        currentView = nextView;
        currentMemory = nextMemory;
        currentMask = nextMask;
        currentRawMemory = nextRawMemory;
      }
      continue;
    }

    const diff = computeViewStateDiff(currentMemory, nextMemory, dispatchResult.data, { actionId: chosen.action, ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}), recordedAtMs });

    const audit =
      !isSafeProbe && dispatchResult.ok && decision.proofTree.winner !== undefined
        ? await auditAndMaybeRollbackExecution({
            monitorState: executionMonitor, environment: input.environment, kb: input.kb, goal: input.goal,
            skipInference: input.decideStep !== undefined && input.kb.rulesById.size === 0, isSafeProbe,
            beforeMemory: currentMemory, beforeInference: inferenceState, afterMemory: nextMemory, afterView: nextView, afterObservedAtMs: recordedAtMs, diff,
            action: chosen.action, ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}), ...(targetNode !== undefined ? { targetNode } : {}),
            params: chosen.params, safety: chosen.safety, dispatchResult, proofTree: decision.proofTree,
            history: plannerHistory, dataReturned, trackingState, dispatch: input.dispatch, getView: input.getView,
            ingestView: (view, previous, observedAtMs) => ingestSanitizedView({ input, view, previous, viewSequence: previous.stepIndex + 1, observedAtMs, groundingCache }),
            nextObservedAtMs: () => readObservedTimestamp(input.clock, stepIndex + 2)
          })
        : undefined;
    if (audit !== undefined && audit.outcome !== "matched" && audit.outcome !== "skipped" && audit.outcome !== "environment_fault") {
      causalTracker.recordDiffExpectationMismatch({ diff, ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}) });
      stableBeforeSig = computeStableStateSignature(currentMemory, causalTracker);
      stableAfterSig = computeStableStateSignature(nextMemory, causalTracker);
      stableStateChanged = stableAfterSig !== stableBeforeSig;
      if (shouldWidenFocusCone(currentMask, { expectationMismatch: true }) || shouldWidenFocusCone(nextMask, { expectationMismatch: true })) {
        forceFullNextStep = true;
        if (!audit.rolledBack) {
          nextMemory = ingestSanitizedView({ input, view: nextView, previous: currentMemory, viewSequence: stepIndex + 1, observedAtMs: recordedAtMs, groundingCache, ...(nextDataReturned !== undefined ? { dataReturned: nextDataReturned } : {}) });
          nextMask = fullFocusMask(nextMemory.nodes.size);
          nextRawMemory = nextMemory;
        }
      }
    }
    if (audit?.rolledBack === true) {
      const activeGoalId = decision.proofTree.goalId ?? input.goal.id ?? input.goal.kind;
      repeatGuard.record({ stepIndex, action: chosen.action, ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}), params: chosen.params, beforeStateSignature: stableBeforeSig, afterStateSignature: stableBeforeSig, ...(effectiveVisitedIds !== undefined ? { visitedItemIds: effectiveVisitedIds } : {}) });
      plannerHistory.push({ stepIndex, stateSignature: stableBeforeSig, goalId: activeGoalId, actionKey: chosen.actionKey, action: chosen.action, ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}) });
      if (audit.shouldUnlatchPriorSequenceStep) trackingState = unlatchPriorSequenceStep(trackingState, decision);
      currentView = audit.effectiveView;
      currentMemory = audit.effectiveMemory;
      currentMask = fullFocusMask(currentMemory.nodes.size);
      currentRawMemory = currentMemory;
      lastCommittedMemory = nextMemory;
      lastCommittedDataReturned = undefined;
      continue;
    }

    const rawTargetNodeId =
      targetRef !== undefined && currentRawMemory !== currentMemory
        ? (findNodeIdByRef(currentRawMemory, targetRef) ?? chosen.targetNodeId)
        : chosen.targetNodeId;
    const rawTargetNode = rawTargetNodeId !== undefined ? currentRawMemory.nodes.get(rawTargetNodeId) : targetNode;
    const recordedDiff = currentRawMemory === currentMemory && nextRawMemory === nextMemory
      ? diff
      : computeViewStateDiff(currentRawMemory, nextRawMemory, dispatchResult.data, { actionId: chosen.action, ...(rawTargetNodeId !== undefined ? { targetNodeId: rawTargetNodeId } : {}), recordedAtMs });
    const isNoEffectSafeProbe = isSafeProbe && !stateChanged && nextDataReturned === undefined;
    if (recordingsEnabled && !isNoEffectSafeProbe) {
      recordings.push({
        stepIndex: recordings.length, beforeView: currentView, afterView: nextView,
        beforeStateSignature: currentRawMemory.stateSignature, afterStateSignature: nextRawMemory.stateSignature, diff: recordedDiff,
        action: { action: chosen.action, ...(rawTargetNodeId !== undefined ? { targetNodeId: rawTargetNodeId } : {}), ...(rawTargetNode !== undefined ? { targetNodeAttributes: rawTargetNode.attributes } : {}), params: chosen.params, safety: chosen.safety, actionKey: chosen.actionKey },
        dispatchResult: { ok: dispatchResult.ok, ...(dispatchResult.data !== undefined ? { data: dispatchResult.data } : {}), ...(dispatchResult.error !== undefined ? { error: dispatchResult.error } : {}), ...(dispatchResult.lasting !== undefined ? { lasting: dispatchResult.lasting } : {}) },
        proofTree: decision.proofTree, recordedAtMs
      });
    }

    repeatGuard.record({
      stepIndex, action: chosen.action, ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}),
      params: chosen.params, beforeStateSignature: stableBeforeSig, afterStateSignature: stableAfterSig,
      ...(dispatchResult.data !== undefined ? { dataReturned: dispatchResult.data } : {}),
      ...(effectiveVisitedIds !== undefined ? { visitedItemIds: effectiveVisitedIds } : {})
    });

    const actionDef = preDispatchActionDef;
    const trackingDecision = isSafeProbe
      ? (() => {
          const { forEachUpdate: _omitted, ...withoutForEachUpdate } = decision;
          return withoutForEachUpdate;
        })()
      : decision;
    trackingState = advanceSymbolicTrackingState({
      previous: trackingState, decision: trackingDecision, executedOk: dispatchResult.ok && audit?.outcome !== "no_effect",
      actionReturnsData: isSafeProbe ? false : actionDef?.returns === "data",
      beforeStateSignature: currentMemory.stateSignature, afterStateSignature: nextMemory.stateSignature,
      ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}),
      ...(dispatchResult.data !== undefined ? { dataReturned: dispatchResult.data } : {})
    });

    if (actionDef?.returns === "data") {
      triedProbeKeys.add(buildSafeProbeKey(currentMemory.stateSignature, chosen.action, chosen.targetNodeId, chosen.params));
    }

    // Data-returning actions (e.g. read_list) are tracked per (stateSignature, collection)
    // so they advance to next_batch instead of looping even when marked repeatable.
    const isRepeatableUnchanged =
      actionDef?.repeatable === true &&
      actionDef?.returns !== "data" &&
      !stableStateChanged;
    if (!isRepeatableUnchanged && decision.forEachAction !== "return_to_source") {
      const activeGoalId = decision.proofTree.goalId ?? input.goal.id ?? input.goal.kind;
      plannerHistory.push({
        stepIndex,
        stateSignature: stableBeforeSig,
        goalId: activeGoalId,
        actionKey: chosen.actionKey,
        action: chosen.action,
        ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}),
        ...(dispatchResult.data !== undefined && (dispatchResult.ok || !isSafeProbe)
          ? { dataReturned: dispatchResult.data }
          : {})
      });
    }

    if (!isSafeProbe && dispatchResult.data !== undefined) {
      dataReturned.push(dispatchResult.data);
    }

    if (isSafeProbe && dispatchResult.ok) {
      const semanticProgressed = probeProgress?.progressed ?? stableStateChanged;
      if (semanticProgressed && input.onExploratoryProgress !== undefined && chosen.safety !== "lasting") {
        await input.onExploratoryProgress(buildExploratoryProgressSample({
          stepIndex: recordings.length > 0 ? recordings.length - 1 : 0,
          beforeView: currentView, afterView: nextView, beforeStateSignature: currentRawMemory.stateSignature,
          afterStateSignature: nextRawMemory.stateSignature, diff: recordedDiff,
          action: { action: chosen.action, ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}), ...(targetNode !== undefined ? { targetNodeAttributes: targetNode.attributes } : {}), params: chosen.params, safety: chosen.safety, actionKey: chosen.actionKey },
          ...(dispatchResult.data !== undefined ? { dispatchData: dispatchResult.data } : {}),
          proofTree: decision.proofTree, recordedAtMs, progressReasons: probeProgress?.reasons ?? [], probeKind,
          ...(activeProbeGoal.inputBindings !== undefined ? { inputBindings: activeProbeGoal.inputBindings } : {})
        }));
      }
      lastStepWasSafeProbe = true;
      lastProbeChangedState = semanticProgressed;
      if (isDisclosureProbe && semanticProgressed) lastDisclosureNodeId = chosen.targetNodeId;
    }

    lastCommittedMemory = currentMemory;
    lastCommittedDataReturned = nextDataReturned;
    currentView = nextView;
    currentMemory = nextMemory;
    currentMask = nextMask;
    currentRawMemory = nextRawMemory;

    if (!dispatchResult.ok) {
      if (isSafeProbe) {
        consecutiveNoProgressProbes += 1;
        lastStepWasSafeProbe = false;
        lastProbeChangedState = false;
        continue;
      }
      return buildActionDispatchFailedOutcome({
        path, reasoningDecisions, llmCalls, teacherCalls, teacherResolutions,
        recordings, proofTrees, dataReturned,
        reason: dispatchResult.error ?? `Dispatch of "${chosen.action}" failed.`, finalView: currentView
      });
    }
  }
}

/** Creates a reusable symbolic FluxNode driver bound to shared default ports and options. */
export function createSymbolicFluxNodeDriver(defaults: SymbolicFluxNodeDriverDefaults = {}): SymbolicFluxNodeDriver {
  return {
    run: (input: SymbolicFluxNodeRunInput) => {
      const mergedOptions = defaults.options !== undefined || input.options !== undefined ? { ...defaults.options, ...input.options } : undefined;
      const mergedRepeatGuardConfig = defaults.repeatGuardConfig !== undefined || input.repeatGuardConfig !== undefined ? { ...defaults.repeatGuardConfig, ...input.repeatGuardConfig } : undefined;
      const onLastingPermission = input.onLastingPermission ?? defaults.onLastingPermission;
      const verifyOffline = input.verifyOffline ?? defaults.verifyOffline;
      const clock = input.clock ?? defaults.clock;
      return runSymbolicFluxNode({
        ...input,
        ...(mergedOptions !== undefined ? { options: mergedOptions } : {}),
        ...(mergedRepeatGuardConfig !== undefined ? { repeatGuardConfig: mergedRepeatGuardConfig } : {}),
        ...(onLastingPermission !== undefined ? { onLastingPermission } : {}),
        ...(verifyOffline !== undefined ? { verifyOffline } : {}),
        ...(clock !== undefined ? { clock } : {})
      });
    }
  };
}
