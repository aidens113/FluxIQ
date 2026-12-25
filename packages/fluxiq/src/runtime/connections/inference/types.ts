import type {
  ConditionClause,
  DerivationStep,
  EvidenceGrade,
  FactAtom,
  FactTerm,
  KnowledgeFact,
  KnowledgeLayer,
  TruthValue
} from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { CompiledKnowledgeBase } from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import type { FactIndex } from "./fact-index.ts";

/** Concrete assertion candidate from KB facts, observations, derived facts, or built-ins. */
export type CandidateAssertion = {
  readonly id: string;
  readonly atom: FactAtom;
  readonly truth: TruthValue;
  readonly derivationStep: DerivationStep;
  readonly matchStrength?: number;
};

/** Deterministic mapping from variable names to ground symbolic terms. */
export type Bindings = Readonly<Record<string, FactTerm>>;

/** Mutable working map used internally while extending bindings during unification. */
export type MutableBindings = Record<string, FactTerm>;

/** One derived fact produced by a stratified FactRule during forward chaining. */
export type DerivedFact = {
  readonly id: string;
  readonly predicate: string;
  readonly args: readonly FactTerm[];
  readonly truth: TruthValue;
  readonly ruleId: string;
  readonly stratum: number;
  readonly layer: KnowledgeLayer;
  readonly evidenceGrade: EvidenceGrade;
  readonly bindings: Bindings;
  readonly supportingIds: readonly string[];
  readonly matchStrength?: number;
  readonly derivationStep: DerivationStep;
};

/** Immutable output of running stratified K3 forward chaining on one working-memory snapshot. */
export type InferenceState = {
  readonly snapshotId: string;
  readonly modelDigest: string;
  readonly stepIndex: number;
  readonly derivedFacts: readonly DerivedFact[];
  readonly derivedFactsByPredicate: ReadonlyMap<string, readonly DerivedFact[]>;
  readonly derivationSteps: readonly DerivationStep[];
  readonly derivationByFactId: ReadonlyMap<string, DerivationStep>;
  readonly extraFacts: readonly KnowledgeFact[];
  readonly inputBindings: Readonly<Record<string, JsonValue>>;
  readonly kb: CompiledKnowledgeBase;
};

/** Inputs required to run stratified K3 forward chaining. */
export type StratifiedInferenceInput = {
  readonly kb: CompiledKnowledgeBase;
  readonly workingMemory: WorkingMemoryState;
  readonly extraFacts?: readonly KnowledgeFact[];
  readonly inputBindings?: Readonly<Record<string, JsonValue>>;
};

/** Read-only context supplied to unification over facts, observations, derived facts, and inputs. */
export type UnificationContext = {
  readonly kb: CompiledKnowledgeBase;
  readonly workingMemory: WorkingMemoryState;
  readonly derivedFacts: readonly DerivedFact[];
  readonly derivedFactsByPredicate: ReadonlyMap<string, readonly DerivedFact[]>;
  readonly extraFacts: readonly KnowledgeFact[];
  readonly inputBindings: Readonly<Record<string, JsonValue>>;
  /**
   * Optional hash-join index covering KB facts, extraFacts, working-memory observations,
   * and incrementally appended derived facts across strata.
   */
  readonly factIndex?: FactIndex;
  /**
   * Optional K3 completeness guard from a materialized `SnapshotKnowledgeSlice`.
   * When omitted, all predicates are treated as complete (`true`) so full-KB callers stay unchanged.
   */
  readonly isAtomComplete?: (atom: FactAtom) => boolean;
};

/** Single matched grounding of an atom or condition sequence with derivation lineage. */
export type ClauseBindingMatch = {
  readonly bindings: Bindings;
  readonly truth: TruthValue;
  readonly derivationSteps: readonly DerivationStep[];
  readonly supportingIds: readonly string[];
  readonly matchStrengths: readonly number[];
};

/** Aggregated K3 evaluation outcome for a list of condition clauses. */
export type ClauseEvaluationResult = {
  readonly truth: TruthValue;
  readonly matches: readonly ClauseBindingMatch[];
  readonly failedConditions: readonly ConditionClause[];
};
