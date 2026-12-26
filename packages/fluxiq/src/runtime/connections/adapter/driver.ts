import type { ContrastiveProofTree } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import {
  environmentActionNodeParams,
  environmentViewWithoutSecrets
} from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { groundAttributeText, type LexiconMatchContext } from "../grounding/index.ts";
import { runStratifiedInference } from "../inference/index.ts";
import { buildSafeProbeKey } from "../knowledge-gap/index.ts";
import {
  buildExploratoryProgressSample,
  evaluateAndMaybeRollbackProbe,
  mergeActiveSubgoalForProbe,
  resolveGapWithDisclosureProbe,
  type ExploratoryProgressAssessment,
  type ExploratoryProgressSample,
  type SymbolicFluxNodeRunInputWithProgress
} from "./disclosure-probe.ts";
import {
  advanceSymbolicTrackingState,
  buildNodeWsdContextMap,
  decideNextSymbolicStep,
  type ActionHistoryEntry,
  type SymbolicRunTrackingState
} from "../planner/index.ts";
import {
  CausalVariableTracker,
  computeStableStateSignature,
  computeViewStateDiff,
  createWorkingMemoryGroundingCache,
  ingestEnvironmentView,
  type WorkingMemoryGroundingCache,
  type WorkingMemoryState
} from "../working-memory/index.ts";
import {
  buildActionDispatchFailedOutcome,
  createEmptyInferenceState,
  isRecoverableReadOnlyDispatchFailure,
  runOfflineEngineGate
} from "./dispatch-recovery.ts";
import { authorizeSymbolicAction, createSymbolicActScope } from "./permission-gate.ts";
import { auditAndMaybeRollbackExecution, createExecutionMonitorState, unlatchPriorSequenceStep } from "./execution-monitor.ts";
import { createSymbolicRepeatGuard, type ProgressAwareSymbolicRepeatGuard } from "./repeat-guard.ts";
import type {
  SymbolicFluxNodeDriver, SymbolicFluxNodeDriverDefaults, SymbolicFluxNodeRunInput,
  SymbolicFluxNodeRunOutcome, SymbolicFluxNodeTraceRecording, SymbolicRunPath
} from "./types.ts";

export type { ExploratoryProgressAssessment, ExploratoryProgressSample, SymbolicFluxNodeRunInputWithProgress };

const DETERMINISTIC_CLOCK_TICK_MS = 1000;

function readObservedTimestamp(
  clock: (() => number) | undefined,
  sequence: number
): number {
  return clock !== undefined ? clock() : sequence * DETERMINISTIC_CLOCK_TICK_MS;
}

function ingestSanitizedView(params: {
  readonly input: SymbolicFluxNodeRunInput;
  readonly view: EnvironmentView;
  readonly previous?: WorkingMemoryState;
  readonly viewSequence: number;
  readonly observedAtMs: number;
  readonly dataReturned?: JsonValue;
  readonly groundingCache: WorkingMemoryGroundingCache;
}): WorkingMemoryState {
  const { input, view, previous, viewSequence, observedAtMs, dataReturned, groundingCache } = params;
  const hasLexicon = input.kb.lexicon.length > 0;
  const hasRules =
    input.kb.factRules.length > 0 ||
    input.kb.transitionRules.length > 0 ||
    input.kb.methodRules.length > 0;
  const skipGroundingForCustomDecider = !hasLexicon && !hasRules && input.decideStep !== undefined;
  const nodeWsdContexts = hasLexicon
    ? buildNodeWsdContextMap(input.environment, view, input.kb.lexicon)
    : undefined;
  return ingestEnvironmentView({
    environment: input.environment,
    view,
    ...(previous !== undefined ? { previous } : {}),
    lexicon: input.kb.lexicon,
    groundingCache,
    ...(skipGroundingForCustomDecider
      ? {}
      : {
          groundText: (groundInput) => {
            const base = nodeWsdContexts?.get(groundInput.nodeId);
            const wsdContext: LexiconMatchContext | undefined =
              nodeWsdContexts !== undefined
                ? {
                    ...(base?.role !== undefined ? { role: base.role } : {}),
                    ...(base !== undefined && base.offeredActions.length > 0
                      ? { offeredActions: base.offeredActions }
                      : {}),
                    coOccurringConcepts: [groundInput.attribute, ...(base?.coOccurringConcepts ?? [])]
                  }
                : undefined;
            return groundAttributeText({
              nodeId: groundInput.nodeId,
              attribute: groundInput.attribute,
              text: groundInput.text,
              lexicon: groundInput.lexicon ?? input.kb.lexicon,
              stepIndex: groundInput.stepIndex,
              observedAtMs: groundInput.observedAtMs,
              ...(wsdContext !== undefined ? { wsdContext } : {})
            });
          }
        }),
    viewSequence,
    observedAtMs,
    ...(dataReturned !== undefined ? { dataReturned } : {})
  });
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
  const decideStep = input.decideStep ?? decideNextSymbolicStep;

  const recordings: SymbolicFluxNodeTraceRecording[] = [];
  const proofTrees: ContrastiveProofTree[] = [];
  const plannerHistory: ActionHistoryEntry[] = [];
  const dataReturned: JsonValue[] = [];
  const triedProbeKeys = new Set<string>();
  const executionMonitor = createExecutionMonitorState();
  const causalTracker = new CausalVariableTracker();
  let trackingState: SymbolicRunTrackingState = {};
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
  let currentMemory = ingestSanitizedView({
    input,
    view: currentView,
    viewSequence: 0,
    observedAtMs: readObservedTimestamp(input.clock, 0),
    groundingCache
  });

  while (true) {
    const stepIndex = currentMemory.stepIndex;
    const inferenceState =
      input.decideStep !== undefined && input.kb.rulesById.size === 0
        ? createEmptyInferenceState(input.kb, currentMemory, input.goal.inputBindings)
        : runStratifiedInference({
            kb: input.kb,
            workingMemory: currentMemory,
            ...(input.goal.inputBindings !== undefined
              ? { inputBindings: input.goal.inputBindings }
              : {})
          });

    const decision = decideStep({
      kb: input.kb, workingMemory: currentMemory, inferenceState, goal: input.goal,
      history: plannerHistory, dataReturned, trackingState,
      ...(executionMonitor.suppressedCandidates.size > 0 ? { suppressedActionKeys: executionMonitor.suppressedCandidates } : {}),
      runState: {
        ...(trackingState.latchedStepIndices !== undefined ? { latchedStepIndices: trackingState.latchedStepIndices } : {}),
        ...(trackingState.batchesRead !== undefined ? { batchesRead: trackingState.batchesRead } : {}),
        ...(trackingState.visitedItemIds !== undefined ? { visitedItemIds: trackingState.visitedItemIds } : {}),
        ...(trackingState.forEachResults !== undefined ? { forEachResults: trackingState.forEachResults } : {})
      },
      nowMs: currentMemory.observedAtMs, environment: input.environment
    });
    reasoningDecisions += 1;
    proofTrees.push(decision.proofTree);

    if (decision.status === "achieved") {
      consecutiveNoProgressProbes = 0;
      lastStepWasSafeProbe = false;
      const offline = await runOfflineEngineGate(
        input,
        recordings,
        recordingsEnabled,
        offlineEngineEnabled
      );
      if (offline.status === "failed") {
        return {
          status: "failed", endingCode: "offline_engine_failed", path,
          reasoningDecisions, llmCalls, teacherCalls, teacherResolutions,
          recordings, proofTrees, dataReturned, offline, reason: offline.reason, finalView: currentView
        };
      }

      if (input.onSaveRecording !== undefined && recordings.length > 0) {
        await input.onSaveRecording(recordings);
      }

      return {
        status: "achieved",
        endingCode: "achieved",
        path,
        reasoningDecisions,
        llmCalls,
        teacherCalls,
        teacherResolutions,
        recordings,
        proofTrees,
        dataReturned,
        offline,
        finalView: currentView
      };
    }

    if (decision.status === "refuted") {
      return {
        status: "failed",
        endingCode: "goal_refuted",
        path,
        reasoningDecisions,
        llmCalls,
        teacherCalls,
        teacherResolutions,
        recordings,
        proofTrees,
        dataReturned,
        offline: {
          status: "skipped_run_incomplete",
          reason: "Goal was refuted before completion."
        },
        reason: decision.goalEvaluation.details,
        finalView: currentView
      };
    }

    if (decision.status === "act") {
      consecutiveNoProgressProbes = 0;
      lastStepWasSafeProbe = false;
      lastDisclosureNodeId = undefined;
      pendingRecoverableDispatchFailureReason = undefined;
    } else if (decision.status === "knowledge_gap" && lastStepWasSafeProbe) {
      consecutiveNoProgressProbes = lastProbeChangedState ? 0 : consecutiveNoProgressProbes + 1;
      lastStepWasSafeProbe = false;
    }

    let chosen = decision.action;
    let isSafeProbe = false;
    let isDisclosureProbe = false;
    let probeKind: "disclosure" | "keyboard" | "passive" = "passive";
    let activeProbeGoal = input.goal;
    if (decision.status === "knowledge_gap" || chosen === undefined) {
      if (pendingRecoverableDispatchFailureReason !== undefined) {
        return buildActionDispatchFailedOutcome({
          path,
          reasoningDecisions,
          llmCalls,
          teacherCalls,
          teacherResolutions,
          recordings,
          proofTrees,
          dataReturned,
          reason: pendingRecoverableDispatchFailureReason,
          finalView: currentView
        });
      }

      if (decision.gap === undefined) {
        return {
          status: "knowledge_gap", endingCode: decision.cycleDetected === true ? "cycle_detected" : "knowledge_gap", path,
          reasoningDecisions, llmCalls, teacherCalls, teacherResolutions, recordings, proofTrees, dataReturned,
          offline: { status: "skipped_run_incomplete", reason: "Run paused at KnowledgeGap before goal completion." },
          ...(decision.cycleDetected === true ? { cycleDetected: true } : {}), finalView: currentView
        };
      }

      activeProbeGoal = mergeActiveSubgoalForProbe(
        input.goal,
        decision.goalEvaluation.activeSubgoal
      );
      const { resolution: gapResolution, isDisclosureProbe: pickedDisclosureProbe, probeKind: pickedProbeKind } =
        await resolveGapWithDisclosureProbe({
          gap: decision.gap,
          environment: input.environment,
          workingMemory: currentMemory,
          inferenceState,
          goal: activeProbeGoal,
          ...(input.gapRecordings !== undefined ? { recordings: input.gapRecordings } : {}),
          triedProbeKeys,
          previousDisclosureNodeId: lastDisclosureNodeId,
          teacherOnGap: input.options?.teacherOnGap ?? "auto",
          ...(input.teacherPort !== undefined ? { teacherPort: input.teacherPort } : {}),
          proofTree: decision.proofTree,
          consecutiveNoProgressProbes
        });
      isDisclosureProbe = pickedDisclosureProbe;
      if (pickedProbeKind !== undefined) probeKind = pickedProbeKind;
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
          gap: decision.gap, ...(decision.cycleDetected === true ? { cycleDetected: true } : {}), reason: pauseReason, finalView: currentView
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
        action: gapResolution.action,
        ...(gapResolution.targetNodeId !== undefined ? { targetNodeId: gapResolution.targetNodeId } : {}),
        params: gapResolution.params,
        safety: gapResolution.safety,
        requiresPermission: gapResolution.safety === "lasting",
        actionKey: gapResolution.actionKey
      };
    }

    const effectiveVisitedIds =
      decision.forEachUpdate?.markVisitedItemId !== undefined
        ? new Set<string>([
            ...(trackingState.visitedItemIds ?? []),
            decision.forEachUpdate.markVisitedItemId
          ])
        : trackingState.visitedItemIds;

    const currentStableSig = computeStableStateSignature(currentMemory, causalTracker);
    const repeatVerdict = repeatGuard.check({
      environment: input.environment,
      action: chosen.action,
      ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}),
      params: chosen.params,
      stateSignature: currentStableSig,
      ...(effectiveVisitedIds !== undefined ? { visitedItemIds: effectiveVisitedIds } : {}),
      ...(decision.forEachAction === "return_to_source" ? { isDrillDownReturn: true } : {})
    });
    if (!repeatVerdict.allowed) {
      return {
        status: "failed", endingCode: repeatVerdict.code, path,
        reasoningDecisions, llmCalls, teacherCalls, teacherResolutions, recordings, proofTrees, dataReturned,
        offline: { status: "skipped_run_incomplete", reason: "Run stopped by repeat-policy guard before dispatch." },
        reason: repeatVerdict.reason, repeatGuardRefusal: repeatVerdict, finalView: currentView
      };
    }

    const targetNode =
      chosen.targetNodeId !== undefined ? currentMemory.nodes.get(chosen.targetNodeId) : undefined;
    const permission = await authorizeSymbolicAction({
      environment: input.environment,
      action: chosen.action,
      ...(targetNode !== undefined ? { targetNode } : {}),
      ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}),
      params: chosen.params,
      safety: chosen.safety,
      actScope,
      ...(input.onLastingPermission !== undefined
        ? { onLastingPermission: input.onLastingPermission }
        : {})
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
        return {
          status: "failed",
          endingCode: "target_ref_unresolved",
          path,
          reasoningDecisions,
          llmCalls,
          teacherCalls,
          teacherResolutions,
          recordings,
          proofTrees,
          dataReturned,
          offline: {
            status: "skipped_run_incomplete",
            reason: "Could not resolve private target ref from working memory."
          },
          reason: `Target node "${chosen.targetNodeId}" has no resolvable environment ref.`,
          finalView: currentView
        };
      }
      const nodeParamKey =
        preDispatchActionDef !== undefined
          ? (environmentActionNodeParams(preDispatchActionDef)[0] ?? "target")
          : "target";
      dispatchParams[nodeParamKey] = targetRef;
    } else if (
      preDispatchActionDef !== undefined &&
      Object.keys(dispatchParams).length === 0 &&
      (preDispatchActionDef.offeredOn === "shown" ||
        environmentActionNodeParams(preDispatchActionDef).length > 0)
    ) {
      return {
        status: "failed",
        endingCode: "target_ref_unresolved",
        path,
        reasoningDecisions,
        llmCalls,
        teacherCalls,
        teacherResolutions,
        recordings,
        proofTrees,
        dataReturned,
        offline: {
          status: "skipped_run_incomplete",
          reason: "Refused dispatching a node-targeted action without targetNodeId or params."
        },
        reason: `Refused to dispatch node-targeted action "${chosen.action}" with empty params and no targetNodeId.`,
        finalView: currentView
      };
    }

    if (permission.isLasting) {
      actScope.markSent(permission.actKey);
    }

    const dispatchResult = await input.dispatch({
      action: chosen.action,
      params: dispatchParams,
      ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}),
      ...(targetRef !== undefined ? { targetRef } : {}),
      safety: chosen.safety
    });

    const isRecoverableReadOnlyFailure =
      !dispatchResult.ok &&
      isRecoverableReadOnlyDispatchFailure({
        safety: chosen.safety,
        isSafeProbe,
        error: dispatchResult.error,
        priorRecoverableFailures: recoverableDispatchFailures
      });

    const nextView = environmentViewWithoutSecrets(
      dispatchResult.view !== undefined ? dispatchResult.view : await input.getView()
    );
    const recordedAtMs = readObservedTimestamp(input.clock, stepIndex + 1);
    const nextMemory = ingestSanitizedView({
      input,
      view: nextView,
      previous: currentMemory,
      viewSequence: stepIndex + 1,
      observedAtMs: recordedAtMs,
      groundingCache,
      ...(!isSafeProbe && !isRecoverableReadOnlyFailure && dispatchResult.data !== undefined
        ? { dataReturned: dispatchResult.data }
        : {})
    });

    causalTracker.observeTransition(currentMemory, nextMemory, {
      actionId: chosen.action,
      ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}),
      safety: chosen.safety,
      stepIndex
    });
    let stableBeforeSig = computeStableStateSignature(currentMemory, causalTracker);
    let stableAfterSig = computeStableStateSignature(nextMemory, causalTracker);
    let stableStateChanged = stableAfterSig !== stableBeforeSig;
    const stateChanged = nextMemory.stateSignature !== currentMemory.stateSignature;
    let probeProgress: ExploratoryProgressAssessment | undefined;
    if (isSafeProbe && dispatchResult.ok && !isRecoverableReadOnlyFailure) {
      const evaluated = await evaluateAndMaybeRollbackProbe({
        environment: input.environment, kb: input.kb,
        skipInference: input.decideStep !== undefined && input.kb.rulesById.size === 0,
        beforeMemory: currentMemory, afterMemory: nextMemory, afterView: nextView, afterObservedAtMs: recordedAtMs,
        beforeInference: inferenceState, goal: activeProbeGoal,
        ...(input.goal.inputBindings !== undefined ? { rootInputBindings: input.goal.inputBindings } : {}),
        probeAction: chosen.action, probeParams: chosen.params, isDisclosureProbe,
        dispatch: input.dispatch, getView: input.getView,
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
        lastStepWasSafeProbe = true;
        lastProbeChangedState = false;
        continue;
      }
    }
    if (isRecoverableReadOnlyFailure) {
      recoverableDispatchFailures += 1;
      pendingRecoverableDispatchFailureReason =
        dispatchResult.error ?? `Dispatch of "${chosen.action}" failed.`;
      const repeatBase = {
        stepIndex,
        action: chosen.action,
        ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}),
        params: chosen.params,
        ...(effectiveVisitedIds !== undefined ? { visitedItemIds: effectiveVisitedIds } : {})
      };
      repeatGuard.record({
        ...repeatBase,
        beforeStateSignature: stableBeforeSig,
        afterStateSignature: stableAfterSig
      });
      const activeGoalId = decision.proofTree.goalId ?? input.goal.id ?? input.goal.kind;
      const historyBase = {
        stepIndex,
        goalId: activeGoalId,
        actionKey: chosen.actionKey,
        action: chosen.action,
        ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {})
      };
      plannerHistory.push({ ...historyBase, stateSignature: stableBeforeSig });
      if (stableStateChanged) {
        plannerHistory.push({ ...historyBase, stateSignature: stableAfterSig });
        repeatGuard.record({
          ...repeatBase,
          beforeStateSignature: stableAfterSig,
          afterStateSignature: stableAfterSig
        });
        currentView = nextView;
        currentMemory = nextMemory;
      }
      continue;
    }

    const diff = computeViewStateDiff(currentMemory, nextMemory, dispatchResult.data, {
      actionId: chosen.action,
      ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}),
      recordedAtMs
    });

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
    }
    if (audit?.rolledBack === true) {
      const activeGoalId = decision.proofTree.goalId ?? input.goal.id ?? input.goal.kind;
      repeatGuard.record({ stepIndex, action: chosen.action, ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}), params: chosen.params, beforeStateSignature: stableBeforeSig, afterStateSignature: stableBeforeSig, ...(effectiveVisitedIds !== undefined ? { visitedItemIds: effectiveVisitedIds } : {}) });
      plannerHistory.push({ stepIndex, stateSignature: stableBeforeSig, goalId: activeGoalId, actionKey: chosen.actionKey, action: chosen.action, ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}) });
      if (audit.shouldUnlatchPriorSequenceStep) trackingState = unlatchPriorSequenceStep(trackingState, decision);
      currentView = audit.effectiveView;
      currentMemory = audit.effectiveMemory;
      continue;
    }

    const isNoEffectFailedProbe = isSafeProbe && !dispatchResult.ok && !stateChanged;
    if (recordingsEnabled && !isNoEffectFailedProbe) {
      recordings.push({
        stepIndex: recordings.length,
        beforeView: currentView,
        afterView: nextView,
        beforeStateSignature: currentMemory.stateSignature,
        afterStateSignature: nextMemory.stateSignature,
        diff,
        action: {
          action: chosen.action,
          ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}),
          ...(targetNode !== undefined ? { targetNodeAttributes: targetNode.attributes } : {}),
          params: chosen.params,
          safety: chosen.safety,
          actionKey: chosen.actionKey
        },
        dispatchResult: {
          ok: dispatchResult.ok,
          ...(dispatchResult.data !== undefined ? { data: dispatchResult.data } : {}),
          ...(dispatchResult.error !== undefined ? { error: dispatchResult.error } : {}),
          ...(dispatchResult.lasting !== undefined ? { lasting: dispatchResult.lasting } : {})
        },
        proofTree: decision.proofTree,
        recordedAtMs
      });
    }

    repeatGuard.record({
      stepIndex,
      action: chosen.action,
      ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}),
      params: chosen.params,
      beforeStateSignature: stableBeforeSig,
      afterStateSignature: stableAfterSig,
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
      previous: trackingState,
      decision: trackingDecision,
      executedOk: dispatchResult.ok && audit?.outcome !== "no_effect",
      actionReturnsData: isSafeProbe ? false : actionDef?.returns === "data",
      beforeStateSignature: currentMemory.stateSignature,
      afterStateSignature: nextMemory.stateSignature,
      ...(chosen.targetNodeId !== undefined ? { targetNodeId: chosen.targetNodeId } : {}),
      ...(dispatchResult.data !== undefined ? { dataReturned: dispatchResult.data } : {})
    });

    if (actionDef?.returns === "data") {
      triedProbeKeys.add(
        buildSafeProbeKey(
          currentMemory.stateSignature,
          chosen.action,
          chosen.targetNodeId,
          chosen.params
        )
      );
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
          beforeView: currentView, afterView: nextView, beforeStateSignature: currentMemory.stateSignature,
          afterStateSignature: nextMemory.stateSignature, diff,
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

    currentView = nextView;
    currentMemory = nextMemory;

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
