import type {
  ConnectionRule,
  ContrastiveProofTree,
  EvidenceGrade,
  FactRule,
  GoalSpec,
  KnowledgeLayer,
  MethodRule,
  ProofRuleKind,
  TransitionRule
} from "@fluxiq/contracts/connections";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type {
  SymbolicBenchmarkLoopResult,
  SymbolicSessionWorld
} from "../planner/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";

/** Input trace and metadata for compiling a verified symbolic run into a parameterized MethodRule chunk. */
export type ChunkCompilationInput = {
  readonly goal: GoalSpec;
  readonly proofTrees: readonly ContrastiveProofTree[];
  readonly workingMemories: readonly WorkingMemoryState[];
  readonly kb?: CompiledKnowledgeBase;
  readonly chunkId?: string;
  readonly name?: string;
  readonly description?: string;
  readonly layer?: KnowledgeLayer;
  readonly evidenceGrade?: EvidenceGrade;
  readonly compiledFlowId?: string;
  readonly createdAtMs?: number;
  readonly source?: string;
};

/** Mapping emitted when a literal input argument is generalized into a typed `$var` binding. */
export type ChunkParameterBinding = {
  readonly inputKey: string;
  readonly variableName: string;
  readonly valueType?: string;
  readonly sampleValue: string | number | boolean | null;
};

/** Output of compiling a verified multi-step symbolic run trace into a reusable MethodRule chunk. */
export type ChunkCompilationResult = {
  readonly chunk: MethodRule;
  readonly parameterBindings: readonly ChunkParameterBinding[];
  readonly derivedFromRules: readonly string[];
  readonly derivedFromObservationIds: readonly string[];
  readonly actionStepCount: number;
};

/** Input required to expand a learned MethodRule chunk back into its primitive derivation tree. */
export type ExpandChunkDerivationInput = {
  readonly chunk: MethodRule;
  readonly kb: CompiledKnowledgeBase;
};

/** One expanded step inside a MethodRule chunk derivation tree. */
export type ExpandedChunkStep = {
  readonly stepIndex: number;
  readonly kind: "action" | "subgoal";
  readonly action?: string;
  readonly goalPredicate?: string;
  readonly ruleId?: string;
  readonly resolvedRule?: ConnectionRule;
  readonly nestedExpansion?: ExpandedChunkDerivation;
  readonly cycleDetected?: boolean;
};

/** Complete recursive primitive derivation tree expanded from a learned MethodRule chunk. */
export type ExpandedChunkDerivation = {
  readonly chunkId: string;
  readonly chunk: MethodRule;
  readonly steps: readonly ExpandedChunkStep[];
  readonly derivedFromRuleIds: readonly string[];
  readonly resolvedRules: readonly ConnectionRule[];
  readonly supportingFactRules: readonly FactRule[];
  readonly supportingTransitionRules: readonly TransitionRule[];
  readonly nestedMethodRules: readonly ExpandedChunkDerivation[];
  readonly missingRuleIds: readonly string[];
  readonly derivedFromObservationIds: readonly string[];
  readonly cycleGuardTriggered: boolean;
  readonly cycleRuleIds: readonly string[];
};

/** Per-step evaluation telemetry captured during chunk-first hierarchical execution. */
export type ChunkedSymbolicStepMetrics = {
  readonly stepIndex: number;
  readonly rulesEvaluated: number;
  readonly usedChunkPath: boolean;
  readonly winningRuleId?: string;
  readonly winningRuleKind?: ProofRuleKind;
  readonly chunkRuleId?: string;
};

/** Input for running a closed-loop symbolic session with chunk-first hierarchical dispatch. */
export type ChunkedSymbolicLoopInput = {
  readonly environment: Environment;
  readonly world: SymbolicSessionWorld;
  readonly kb: CompiledKnowledgeBase;
  readonly goal: GoalSpec;
  readonly allowLasting?: boolean;
};

/** Closed-loop symbolic session result enriched with rule-evaluation and chunk-dispatch telemetry. */
export type ChunkedSymbolicLoopResult = SymbolicBenchmarkLoopResult & {
  readonly totalRulesEvaluated: number;
  readonly chunkFiredSteps: number;
  readonly fallbackSteps: number;
  readonly stepMetrics: readonly ChunkedSymbolicStepMetrics[];
  readonly activeChunkIds: readonly string[];
};
