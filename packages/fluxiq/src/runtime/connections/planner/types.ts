import type {
  ActionSafetyLevel,
  ContrastiveProofTree,
  FactAtom,
  GoalSpec,
  KnowledgeGap,
  TruthValue
} from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { Bindings, InferenceState } from "../inference/index.ts";
import type {
  CompiledKnowledgeBase,
  KBQueryProvider,
  SnapshotKnowledgeSlice,
  WorkingSetBudget
} from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";

/** Contextual inputs for multi-dimensional transparent rule scoring. */
export type ScoringContext = {
  readonly nowMs?: number;
  readonly linguisticMatchStrength?: number;
  readonly specificityBonus?: number;
  readonly tieBreakerId?: string;
};

/** K3 evaluation outcome for a GoalSpec against the current symbolic state. */
export type GoalEvaluationResult = {
  readonly truth: TruthValue;
  readonly details: string;
  readonly activeSubgoal?: GoalSpec;
  readonly matchedBindings?: readonly Bindings[];
};

/** One prior symbolic action recorded for deterministic cycle detection. */
export type ActionHistoryEntry = {
  readonly stepIndex: number;
  readonly stateSignature: string;
  readonly goalId: string;
  readonly actionKey: string;
  readonly action: string;
  readonly targetNodeId?: string;
  readonly dataReturned?: JsonValue;
};

/** Concrete resolved action selected by the symbolic planner. */
export type ResolvedSymbolicAction = {
  readonly action: string;
  readonly targetNodeId?: string;
  readonly params: Readonly<Record<string, JsonValue>>;
  readonly safety: ActionSafetyLevel;
  readonly requiresPermission: boolean;
  readonly actionKey: string;
};

/** Run-scoped goal evaluation state matching the frozen WS-5 `GoalEvaluationRunState` contract. */
export type SymbolicGoalRunState = {
  readonly latchedStepIndices?: ReadonlySet<number> | undefined;
  readonly batchesRead?: number | undefined;
  readonly hasNextBatchControl?: boolean | undefined;
  readonly hasDataExtractionAction?: boolean | undefined;
  readonly visitedItemIds?: ReadonlySet<string> | undefined;
  readonly forEachResults?: readonly JsonObject[] | undefined;
};

/** One active frame on the planner's Soar-style subgoal stack. */
export type SymbolicSubgoalFrame = {
  readonly ruleId?: string;
  readonly goal: FactAtom;
  readonly depth: number;
  readonly bindings: Readonly<Record<string, JsonValue>>;
};

/** Phase of `for_each` drill-down execution emitted by `decideNextSymbolicStep`. */
export type SymbolicForEachPhase =
  | "extract_source"
  | "open_next_item"
  | "run_item_goal"
  | "return_to_source"
  | "done";

/** Incremental `for_each` tracking update emitted by `decideNextSymbolicStep` for callers to commit. */
export type SymbolicForEachUpdate = {
  readonly activeItemId?: string;
  readonly clearActiveItem?: boolean;
  readonly activeItemOriginSignature?: string;
  readonly activeItemOriginContextKey?: string;
  readonly activeItemDataStartIndex?: number;
  readonly sourceDataEndIndex?: number;
  readonly markVisitedItemId?: string;
  readonly appendResult?: JsonObject;
};

/** Persistent per-run planner tracking state across snapshots (latching, batches, drill-down). */
export type SymbolicRunTrackingState = {
  readonly latchedStepIndices?: ReadonlySet<number>;
  readonly batchesRead?: number;
  readonly readCollectionKeys?: ReadonlySet<string>;
  readonly batchReadStateKeys?: ReadonlySet<string>;
  readonly visitedItemIds?: ReadonlySet<string>;
  readonly activeItemId?: string;
  readonly activeItemOriginSignature?: string;
  readonly activeItemOriginContextKey?: string;
  readonly activeItemDataStartIndex?: number;
  readonly sourceDataEndIndex?: number;
  readonly forEachResults?: readonly JsonObject[];
  readonly subgoalStack?: readonly SymbolicSubgoalFrame[];
};

/** Terminal or actionable decision outcome produced by `decideNextSymbolicStep`. */
export type SymbolicDecisionStatus = "achieved" | "act" | "knowledge_gap" | "refuted";

/** Deterministic symbolic planner decision with full ContrastiveProofTree and optional KnowledgeGap. */
export type SymbolicDecision = {
  readonly status: SymbolicDecisionStatus;
  readonly goalEvaluation: GoalEvaluationResult;
  readonly action?: ResolvedSymbolicAction;
  readonly requiresPermission?: boolean;
  readonly cycleDetected?: boolean;
  readonly proofTree: ContrastiveProofTree;
  readonly gap?: KnowledgeGap;
  readonly latchedStepIndices?: ReadonlySet<number>;
  readonly subgoalStack?: readonly SymbolicSubgoalFrame[];
  readonly forEachAction?: SymbolicForEachPhase;
  readonly forEachUpdate?: SymbolicForEachUpdate;
};

/** Inputs required to compute the next symbolic decision on a single working-memory snapshot. */
export type ResolveSymbolicStepInput = (
  | { readonly kb: CompiledKnowledgeBase; readonly slice?: SnapshotKnowledgeSlice }
  | { readonly kb?: CompiledKnowledgeBase; readonly slice: SnapshotKnowledgeSlice }
) & {
  readonly workingMemory: WorkingMemoryState;
  readonly inferenceState: InferenceState;
  readonly goal: GoalSpec;
  readonly history?: readonly ActionHistoryEntry[];
  readonly dataReturned?: readonly JsonValue[];
  readonly runState?: SymbolicGoalRunState;
  readonly trackingState?: SymbolicRunTrackingState;
  readonly nowMs?: number;
  readonly allowLasting?: boolean;
  readonly blockLasting?: boolean;
  readonly environment?: Environment;
  readonly isAtomComplete?: (atom: FactAtom) => boolean;
  /** Session-scoped suppressed candidate keys (`stateSignature::ruleId::targetNodeId`) or `actionKey`s. */
  readonly suppressedActionKeys?: ReadonlySet<string>;
};

/** Step execution result returned by an environment world adapter during benchmark runs. */
export type SymbolicSessionStepResult = {
  readonly ok: boolean;
  readonly view?: EnvironmentView;
  readonly data?: JsonValue;
  readonly error?: string;
  readonly lasting?: string;
};

/** Structural world adapter accepted by `runSymbolicBenchmarkLoop`. */
export type SymbolicSessionWorld = {
  readonly currentView: () => EnvironmentView;
  readonly perform?: (action: string, params: JsonObject) => SymbolicSessionStepResult;
  readonly execute?: (action: string, params: JsonObject) => SymbolicSessionStepResult;
};

/** Per-step trace captured by `runSymbolicBenchmarkLoop`. */
export type SymbolicSessionStepTrace = {
  readonly stepIndex: number;
  readonly workingMemory: WorkingMemoryState;
  readonly inferenceState: InferenceState;
  readonly decision: SymbolicDecision;
  readonly decisionMs: number;
  readonly executionResult?: SymbolicSessionStepResult;
};

/** Terminal status of a closed-loop symbolic benchmark session. */
export type SymbolicSessionStatus =
  | "achieved"
  | "knowledge_gap"
  | "refuted"
  | "cycle_stopped"
  | "permission_required";

/** Inputs for `runSymbolicBenchmarkLoop`. */
export type SymbolicBenchmarkLoopInput = (
  | {
      readonly kb: CompiledKnowledgeBase;
      readonly slice?: SnapshotKnowledgeSlice;
      readonly resolveSlice?: (view: EnvironmentView, stepIndex: number) => SnapshotKnowledgeSlice;
    }
  | {
      readonly kb?: CompiledKnowledgeBase;
      readonly slice: SnapshotKnowledgeSlice;
      readonly resolveSlice?: (view: EnvironmentView, stepIndex: number) => SnapshotKnowledgeSlice;
    }
  | {
      readonly kb?: CompiledKnowledgeBase;
      readonly slice?: SnapshotKnowledgeSlice;
      readonly resolveSlice: (view: EnvironmentView, stepIndex: number) => SnapshotKnowledgeSlice;
    }
) & {
  readonly environment: Environment;
  readonly world: SymbolicSessionWorld;
  readonly goal: GoalSpec;
  readonly maxCycleSafeSteps?: number;
  readonly allowLasting?: boolean;
  readonly isAtomComplete?: (atom: FactAtom) => boolean;
};

/** Inputs for `runSymbolicSliceLoop` backed by a live two-phase `KBQueryProvider`. */
export type SymbolicSliceLoopInput = {
  readonly environment: Environment;
  readonly world: SymbolicSessionWorld;
  readonly provider: KBQueryProvider;
  readonly goal: GoalSpec;
  readonly budget?: WorkingSetBudget;
  readonly maxCycleSafeSteps?: number;
  readonly allowLasting?: boolean;
  readonly isAtomComplete?: (atom: FactAtom) => boolean;
};

/** Complete execution trace and timing summary returned by `runSymbolicBenchmarkLoop`. */
export type SymbolicBenchmarkLoopResult = {
  readonly status: SymbolicSessionStatus;
  readonly steps: readonly SymbolicSessionStepTrace[];
  readonly history: readonly ActionHistoryEntry[];
  readonly dataReturned: readonly JsonValue[];
  readonly totalDecisionMs: number;
  readonly medianDecisionMs: number;
  readonly finalDecision: SymbolicDecision;
  readonly trackingState?: SymbolicRunTrackingState;
};
