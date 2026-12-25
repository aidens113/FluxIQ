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
  readonly nowMs?: number;
  readonly allowLasting?: boolean;
  readonly blockLasting?: boolean;
  readonly environment?: Environment;
  readonly isAtomComplete?: (atom: FactAtom) => boolean;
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
};
