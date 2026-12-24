import type {
  ConditionClause,
  EvidenceGrade,
  FactAtom,
  KnowledgeLayer,
  KnowledgePack,
  SymbolicObservation,
  TransitionRule,
  ViewStateDiff
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { KnowledgeVerificationResult } from "../knowledge-base/index.ts";

/** Outcome reported for one observed action transition during execution or replay. */
export type ObservedTransitionOutcome = "matched" | "unexpected" | "transport_error";

/** Strict separation between positive evidence, transient faults, and logical counterexamples. */
export type ExecutionOutcomeClassification =
  | "positive"
  | "environment_fault"
  | "logical_counterexample";

/** One observed pre/post transition sample used for induction, specialization, or verification. */
export type ObservedTransitionSample = {
  readonly sampleId: string;
  readonly contextKey: string;
  readonly beforeObservations: readonly SymbolicObservation[];
  readonly beforeFacts?: readonly FactAtom[];
  readonly action: string;
  readonly targetNodeId?: string;
  readonly targetAttributes?: Readonly<Record<string, JsonValue>>;
  readonly params?: Readonly<Record<string, JsonValue>>;
  readonly afterObservations: readonly SymbolicObservation[];
  readonly stateDiff: ViewStateDiff;
  readonly outcome: ObservedTransitionOutcome;
  readonly errorKind?: string;
  readonly inputBindings?: Readonly<Record<string, JsonValue>>;
  readonly observedAtMs?: number;
};

/** Auditable record of a logical counterexample or transient environment fault observed against a rule. */
export type CounterexampleRecord = {
  readonly counterexampleId: string;
  readonly ruleId: string;
  readonly sampleId: string;
  readonly contextKey: string;
  readonly classification: "logical_counterexample" | "environment_fault";
  readonly action: string;
  readonly targetNodeId?: string;
  readonly reason: string;
  readonly beforeObservations: readonly SymbolicObservation[];
  readonly afterObservations: readonly SymbolicObservation[];
  readonly stateDiff: ViewStateDiff;
  readonly recordedAtMs: number;
  readonly errorKind?: string;
};

/** Variable generalization metadata emitted during typed LGG anti-unification. */
export type GeneralizedBindingVariable = {
  readonly variableName: string;
  readonly bindingKey: string;
  readonly valueType?: string;
};

/** Input accepted by `induceTransitionRuleFromSamples`. */
export type InduceTransitionRuleInput = {
  readonly ruleId: string;
  readonly samples: readonly ObservedTransitionSample[];
  readonly environment: Environment;
  readonly layer?: KnowledgeLayer;
  readonly name?: string;
  readonly description?: string;
  readonly source?: string;
  readonly nowMs?: number;
};

/** Result of typed LGG anti-unification over observed transition samples. */
export type InductionCandidateResult = {
  readonly ok: boolean;
  readonly rule?: TransitionRule;
  readonly positiveSampleIds: readonly string[];
  readonly ignoredFaultSampleIds: readonly string[];
  readonly ignoredCounterexampleSampleIds: readonly string[];
  readonly generalizedVariables: readonly GeneralizedBindingVariable[];
  readonly droppedVolatileAttributes: readonly string[];
  readonly reasons: readonly string[];
};

/** Extracted hypothesis describing the condition and resulting state of an unexpected detour. */
export type DetourTriggerHypothesis = {
  readonly hypothesisId: string;
  readonly triggerCondition: ConditionClause;
  readonly observedAfterContext: Readonly<Record<string, JsonValue>>;
  readonly observedAfterPredicates: readonly FactAtom[];
  readonly sourceRuleId: string;
  readonly counterexampleSampleId: string;
  readonly reason: string;
};

/** Input accepted by `specializeRuleFromCounterexample`. */
export type SpecializeRuleFromCounterexampleInput = {
  readonly rule: TransitionRule;
  readonly positiveSamples: readonly ObservedTransitionSample[];
  readonly counterexample: ObservedTransitionSample;
  readonly environment?: Environment;
  readonly specializedRuleId?: string;
  readonly counterexampleId?: string;
  readonly nowMs?: number;
};

/** Result of refining a TransitionRule's `when` guard from a logical counterexample. */
export type SpecializeRuleResult = {
  readonly ok: boolean;
  readonly rule: TransitionRule;
  readonly addedGuards: readonly ConditionClause[];
  readonly counterexampleRecord: CounterexampleRecord;
  readonly detourHypothesis?: DetourTriggerHypothesis;
  readonly reasons: readonly string[];
};

/** Held-out recording supplied to `evaluateAndPromoteRule` for offline contradiction checks. */
export type VerificationRecording =
  | {
      readonly recordingId: string;
      readonly samples: readonly ObservedTransitionSample[];
    }
  | {
      readonly recordingId: string;
      readonly beforeView: EnvironmentView;
      readonly afterView: EnvironmentView;
      readonly action: string;
      readonly targetRef?: string;
      readonly targetNodeId?: string;
      readonly params?: Readonly<Record<string, JsonValue>>;
      readonly dataReturned?: JsonValue;
      readonly contextKey?: string;
      readonly inputBindings?: Readonly<Record<string, JsonValue>>;
      readonly outcome?: ObservedTransitionOutcome;
      readonly errorKind?: string;
      readonly observedAtMs?: number;
    };

/** One contradiction detected while replaying a candidate rule against a held-out recording. */
export type PromotionContradiction = {
  readonly recordingId: string;
  readonly sampleId: string;
  readonly reason: string;
  readonly expectedSummary: string;
  readonly observedSummary: string;
};

/** Input accepted by `evaluateAndPromoteRule`. */
export type EvaluateAndPromoteRuleInput = {
  readonly candidate: TransitionRule;
  readonly basePacks: readonly KnowledgePack[];
  readonly environment: Environment;
  readonly verificationRecordings: readonly VerificationRecording[];
  readonly candidatePackId?: string;
  readonly rejectShadowedRules?: boolean;
  readonly nowMs?: number;
};

/** Deterministic static-verification and offline-replay promotion decision for a candidate rule. */
export type PromotionDecision = {
  readonly accepted: boolean;
  readonly previousGrade: EvidenceGrade;
  readonly nextGrade: EvidenceGrade;
  readonly promotedRule?: TransitionRule;
  readonly staticVerification: KnowledgeVerificationResult;
  readonly recordingsChecked: number;
  readonly matchedTransitions: number;
  readonly contradictions: readonly PromotionContradiction[];
  readonly reasons: readonly string[];
};
