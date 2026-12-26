import type {
  ActionSafetyLevel,
  ConditionClause,
  FactAtom,
  GoalSpec,
  TransitionRule,
  TruthValue
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { Bindings, DerivedFact, FactIndex } from "../../inference/index.ts";

/** Hard safety ceiling on symbolic lookahead projection depth. */
export const LOOKAHEAD_HARD_MAX_DEPTH = 4;

/** Hard safety ceiling on total expanded states per lookahead invocation. */
export const LOOKAHEAD_HARD_MAX_EXPANSIONS = 64;

/** Hard safety ceiling on candidate actions expanded per state. */
export const LOOKAHEAD_HARD_MAX_BRANCHING_FACTOR = 6;

/** Hard safety ceiling on wall-clock lookahead time budget in milliseconds. */
export const LOOKAHEAD_HARD_MAX_TIME_BUDGET_MS = 20;

/** Default projection depth when omitted from `LookaheadBudget`. */
export const LOOKAHEAD_DEFAULT_MAX_DEPTH = 3;

/** Minimum Beta-Bernoulli posterior reliability required for the depth-1 goal fast path. */
export const LOOKAHEAD_FAST_PATH_MIN_RELIABILITY = 0.7;

/** Frozen deterministic scoring weights for bounded symbolic lookahead trajectories. */
export const LOOKAHEAD_SCORING_WEIGHTS = Object.freeze({
  discountGamma: 0.85,
  goalSatisfiedValue: 100,
  regressionWeight: 40,
  refutedPenalty: -100,
  baseScoreScale: 0.005,
  baseScoreCap: 2,
  readOnlyMargin: 1.5,
  reversibleMargin: 1.0,
  lastingGoalPenalty: -30,
  lastingNonGoalPenalty: -80,
  infoGainWeight: 4,
  scoreEpsilon: 1e-9
});

/** Bounded search budget parameters (clamped internally to hard safety ceilings). */
export type LookaheadBudget = {
  /** Maximum projection depth (`1..4`, default `3`). */
  readonly maxDepth?: number;
  /** Maximum state expansions per invocation (`1..64`, default `64`). */
  readonly maxExpansions?: number;
  /** Maximum candidate actions expanded per state (`1..6`, default `6`). */
  readonly branchingFactor?: number;
  /** Maximum wall-clock time budget in milliseconds (`0.1..5`, default `5`). */
  readonly timeBudgetMs?: number;
  /** Per-step temporal discount factor in `(0, 1]` (default `0.85`). */
  readonly discountGamma?: number;
};

/** Pre-evaluated root candidate action supplied to `planSymbolicLookahead`. */
export type LookaheadCandidateAction = {
  /** Originating transition rule providing `when`, `do`, `expect`, and provenance reliability. */
  readonly rule: TransitionRule;
  /** Grounded variable bindings matching `rule.when` in the base state. */
  readonly bindings: Bindings;
  /** Canonical deterministic action key (e.g. from `buildActionKey`). */
  readonly actionKey: string;
  /** Local single-step heuristic score (e.g. `ScoreBreakdown.totalScore`). */
  readonly baseScore: number;
  /** Resolved concrete target node id, when applicable. */
  readonly targetNodeId?: string;
  /** Optional pre-resolved effective safety level (upgraded monotonically, never downgraded). */
  readonly safety?: ActionSafetyLevel;
  /** Explicit per-candidate authorization when effective safety is `lasting`. */
  readonly lastingAuthorized?: boolean;
  /** Optional precomputed Shannon expected information gain (bits per unit cost). */
  readonly expectedInfoGainBits?: number;
  /** Optional resolved action parameters included in trajectory explanations. */
  readonly params?: Readonly<Record<string, JsonValue>>;
};

/** Input accepted by `planSymbolicLookahead`. */
export type SymbolicLookaheadInput = {
  /** Base read-only `FactIndex` (never mutated by lookahead projections). */
  readonly factIndex: FactIndex;
  /** Target goal expressed as a `GoalSpec`. */
  readonly goal?: GoalSpec;
  /** Target goal expressed directly as K3 `FactAtom` or `ConditionClause` entries. */
  readonly goalAtoms?: readonly (FactAtom | ConditionClause)[];
  /** Root candidate actions applicable in the base state. */
  readonly candidates: readonly LookaheadCandidateAction[];
  /** Optional rule pool used for depth >= 2 expansion (defaults to `factIndex.kb.transitionRules` plus candidate rules). */
  readonly transitionRules?: readonly TransitionRule[];
  /** Optional derived facts map matching `factIndex` for zero-copy donor borrowing. */
  readonly derivedFactsByPredicate?: ReadonlyMap<string, readonly DerivedFact[]>;
  /** Optional input bindings used during condition and goal evaluation. */
  readonly inputBindings?: Readonly<Record<string, JsonValue>>;
  /** Optional environment contract for monotonic safety upgrades and Shannon EIG scoring. */
  readonly environment?: Environment;
  /** Optional K3 completeness guard from a materialized knowledge slice. */
  readonly isAtomComplete?: (atom: FactAtom) => boolean;
  /** Global authorization flag for `lasting` actions (default `false`). */
  readonly allowLasting?: boolean;
  /** Hard override blocking all `lasting` actions even if individually authorized (default `false`). */
  readonly blockLasting?: boolean;
  /** Enables optional Shannon expected info-gain bonus when no trajectory achieves the goal (default `true`). */
  readonly enableInfoGainBonus?: boolean;
  /** Search budget parameters (clamped to hard ceilings). */
  readonly budget?: LookaheadBudget;
  /** Optional monotonic clock hook in milliseconds (defaults to `performance.now`). */
  readonly nowMs?: () => number;
};

/** Single projected transition step inside a lookahead trajectory. */
export type LookaheadStep = {
  readonly depth: number;
  readonly ruleId: string;
  readonly action: string;
  readonly actionKey: string;
  readonly targetNodeId?: string;
  readonly safety: ActionSafetyLevel;
  readonly stepReliability: number;
  readonly cumulativeReliability: number;
  readonly goalTruth: TruthValue;
  readonly remainingGoalAtoms: number;
  readonly totalGoalAtoms: number;
  readonly appliedExpectationCount: number;
};

/** Structured lookahead evaluation summary emitted for each root candidate. */
export type CandidateLookaheadSummary = {
  readonly ruleId: string;
  readonly action: string;
  readonly actionKey: string;
  readonly targetNodeId?: string;
  readonly safety: ActionSafetyLevel;
  readonly baseScore: number;
  readonly lookaheadScore: number;
  readonly reliability: number;
  readonly safetyMargin: number;
  readonly infoGainBonus: number;
  readonly remainingGoalAtoms: number;
  readonly totalGoalAtoms: number;
  readonly goalTruth: TruthValue;
  readonly containsLasting: boolean;
  readonly projected: boolean;
  readonly blockedBySafety: boolean;
  readonly prunedByBranching: boolean;
  readonly bestTrajectory: readonly LookaheadStep[];
  readonly reason: string;
};

/** Reason code when `planSymbolicLookahead` exits via its sub-millisecond fast path. */
export type LookaheadFastPathReason =
  | "no_candidates"
  | "all_candidates_lasting_blocked"
  | "single_candidate"
  | "depth1_goal_high_confidence";

/** Terminal status returned by `planSymbolicLookahead`. */
export type SymbolicLookaheadStatus =
  | "selected"
  | "no_candidates"
  | "blocked_all_lasting"
  | "no_goal";

/** Deterministic output of `planSymbolicLookahead` with full trajectory explanation. */
export type SymbolicLookaheadResult = {
  readonly status: SymbolicLookaheadStatus;
  readonly selectedCandidate?: LookaheadCandidateAction;
  readonly selectedRuleId?: string;
  readonly selectedActionKey?: string;
  readonly bestTrajectory: readonly LookaheadStep[];
  readonly bestTrajectoryGoalTruth: TruthValue;
  readonly bestTrajectoryReliability: number;
  readonly bestTrajectoryScore: number;
  readonly depthReached: number;
  readonly nodesExpanded: number;
  readonly elapsedMs: number;
  readonly fastPathUsed: boolean;
  readonly fastPathReason?: LookaheadFastPathReason;
  readonly timedOut: boolean;
  readonly perCandidateLookaheadScore: readonly CandidateLookaheadSummary[];
  readonly explanation: string;
};
