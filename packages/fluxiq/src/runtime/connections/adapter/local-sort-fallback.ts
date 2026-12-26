import type { JsonValue } from "@fluxiq/contracts/core";
import type { InferenceState } from "../inference/index.ts";
import {
  collectBatchReadFactKeys,
  computeViewReadProgress,
  evaluateGoalSatisfaction,
  hasApplicableSortTransitionForView,
  hasEnvironmentSortSatisfied,
  hasNextBatchControlInView,
  resolveExtractGoalForSortFallback,
  type ActionHistoryEntry,
  type SymbolicDecision,
  type SymbolicRunTrackingState
} from "../planner/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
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
