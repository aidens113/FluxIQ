import type {
  ConceptLexiconEntry,
  ConnectionRule,
  FactRule,
  KnowledgeFact,
  KnowledgePack,
  MethodRule,
  TransitionRule
} from "@fluxiq/contracts/connections";

import type { RelationClosureIndex } from "./relation-closures.ts";

/** One stratum bucket of compiled FactRules, evaluated in ascending stratum order. */
export type FactRuleStratumBucket = {
  readonly stratum: number;
  readonly rules: readonly FactRule[];
};

/** Compiled, immutable layered symbolic knowledge base shared read-only across runs. */
export type CompiledKnowledgeBase = {
  readonly modelDigest: string;
  readonly packIds: readonly string[];
  readonly packs: readonly KnowledgePack[];
  readonly environmentId?: string;
  readonly facts: readonly KnowledgeFact[];
  readonly factsById: ReadonlyMap<string, KnowledgeFact>;
  readonly factsByPredicate: ReadonlyMap<string, readonly KnowledgeFact[]>;
  readonly directParentsByConcept: ReadonlyMap<string, ReadonlySet<string>>;
  /** Every ancestor of a concept along `is_a`, computed when first asked and remembered. */
  readonly ancestorsOf: (concept: string) => ReadonlySet<string>;
  /** Every concept that is a kind of this one along `is_a`, computed when first asked and remembered. */
  readonly descendantsOf: (concept: string) => ReadonlySet<string>;
  readonly isSubtypeOf: (child: string, ancestor: string) => boolean;
  /** Lazy, cycle-safe adjacency and closure index for the 14 canonical binary relations. */
  readonly relations: RelationClosureIndex;
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly lexiconById: ReadonlyMap<string, ConceptLexiconEntry>;
  readonly lexiconByConcept: ReadonlyMap<string, readonly ConceptLexiconEntry[]>;
  readonly lexiconBySurfaceForm: ReadonlyMap<string, readonly ConceptLexiconEntry[]>;
  readonly factRules: readonly FactRule[];
  readonly factRulesByStratum: readonly FactRuleStratumBucket[];
  readonly factRulesByPredicate: ReadonlyMap<string, readonly FactRule[]>;
  readonly transitionRules: readonly TransitionRule[];
  readonly transitionRulesByAction: ReadonlyMap<string, readonly TransitionRule[]>;
  readonly methodRules: readonly MethodRule[];
  readonly methodRulesByGoalPredicate: ReadonlyMap<string, readonly MethodRule[]>;
  readonly rulesById: ReadonlyMap<string, ConnectionRule>;
};

export type KnowledgeVerificationSeverity = "error" | "warning";

export type KnowledgeVerificationCode =
  | "undeclared_attribute"
  | "undeclared_action"
  | "fact_rule_cycle"
  | "invalid_stratum"
  | "transition_conflict"
  | "shadowed_rule"
  | "safety_violation";

/** Single static diagnostic reported by the Static Knowledge Verifier. */
export type KnowledgeVerificationIssue = {
  readonly code: KnowledgeVerificationCode;
  readonly severity: KnowledgeVerificationSeverity;
  readonly message: string;
  readonly packId?: string;
  readonly ruleId?: string;
  readonly relatedRuleId?: string;
  readonly predicate?: string;
  readonly attribute?: string;
  readonly action?: string;
};

/** Optional verification behavior controls. */
export type KnowledgeVerificationOptions = {
  readonly rejectShadowedRules?: boolean;
};

/** Outcome of running static soundness, stratification, conflict, and safety checks over packs. */
export type KnowledgeVerificationResult = {
  readonly ok: boolean;
  readonly issues: readonly KnowledgeVerificationIssue[];
};

/** Options for projecting a compiled knowledge base into read-only inspector snapshots. */
export type InspectorProjectionOptions = {
  readonly generatedAtMs?: number;
};
