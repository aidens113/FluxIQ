import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type {
  ConceptLexiconEntry,
  ConnectionRule,
  FactAtom,
  GoalSpec,
  KnowledgeFact,
  KnowledgePack,
  ViewStateDiff
} from "@fluxiq/contracts/connections";

/** Draft input for defining a validated, digest-stamped KnowledgePack. */
export type KnowledgePackDraft = Omit<KnowledgePack, "digest"> & {
  readonly digest?: string | undefined;
};

/** Pair representing an existing entry whose canonical representation changed between packs. */
export type KnowledgePackUpdatedEntry<T extends { readonly id: string }> = {
  readonly id: string;
  readonly before: T;
  readonly after: T;
};

/** Deterministic added, updated, and removed lists for one KnowledgePack collection. */
export type KnowledgePackSectionDiff<T extends { readonly id: string }> = {
  readonly added: readonly T[];
  readonly updated: readonly KnowledgePackUpdatedEntry<T>[];
  readonly removed: readonly T[];
};

/** Entry counts summarizing changes across all sections of a KnowledgePackDiff. */
export type KnowledgePackDiffSummary = {
  readonly factsAdded: number;
  readonly factsUpdated: number;
  readonly factsRemoved: number;
  readonly lexiconAdded: number;
  readonly lexiconUpdated: number;
  readonly lexiconRemoved: number;
  readonly rulesAdded: number;
  readonly rulesUpdated: number;
  readonly rulesRemoved: number;
};

/** Deterministic structural diff between two KnowledgePacks. */
export type KnowledgePackDiff = {
  readonly beforeId: string;
  readonly afterId: string;
  readonly beforeVersion: string;
  readonly afterVersion: string;
  readonly beforeDigest: string;
  readonly afterDigest: string;
  readonly hasChanges: boolean;
  readonly summary: KnowledgePackDiffSummary;
  readonly facts: KnowledgePackSectionDiff<KnowledgeFact>;
  readonly lexicon: KnowledgePackSectionDiff<ConceptLexiconEntry>;
  readonly rules: KnowledgePackSectionDiff<ConnectionRule>;
};

/** Domain-neutral labeled example supplied to a fine-tuning teacher. */
export type KnowledgeFineTuneExample = {
  readonly id: string;
  readonly description: string;
  readonly goal?: GoalSpec | undefined;
  readonly observedFacts?: readonly FactAtom[] | undefined;
  readonly expectedAction?: string | undefined;
  readonly expectedConcepts?: readonly string[] | undefined;
  readonly labels?: readonly string[] | undefined;
  readonly metadata?: JsonObject | undefined;
};

/** Recorded action-transition step inside a fine-tuning trace. */
export type KnowledgeFineTuneTraceStep = {
  readonly action: string;
  readonly targetNodeId?: string | undefined;
  readonly params?: Readonly<Record<string, JsonValue>> | undefined;
  readonly diff?: ViewStateDiff | undefined;
  readonly outcome?: "succeeded" | "failed" | "blocked" | undefined;
  readonly notes?: string | undefined;
};

/** Recorded execution trace supplied to a fine-tuning teacher. */
export type KnowledgeFineTuneTrace = {
  readonly id: string;
  readonly goal?: GoalSpec | undefined;
  readonly environmentId?: string | undefined;
  readonly steps: readonly KnowledgeFineTuneTraceStep[];
  readonly succeeded?: boolean | undefined;
  readonly metadata?: JsonObject | undefined;
};

/** Input payload delivered to a teacher port during KnowledgePack fine-tuning. */
export type KnowledgeTeacherRequest = {
  readonly basePack: KnowledgePack;
  readonly examples: readonly KnowledgeFineTuneExample[];
  readonly traces: readonly KnowledgeFineTuneTrace[];
  readonly environmentId?: string | undefined;
};

/**
 * Unvalidated proposal returned by an external teacher or offline generator.
 * Each entry is validated individually against `@fluxiq/contracts/connections` schemas.
 */
export type KnowledgeTeacherProposal = {
  readonly facts?: readonly unknown[] | undefined;
  readonly lexicon?: readonly unknown[] | undefined;
  readonly rules?: readonly unknown[] | undefined;
  readonly notes?: readonly string[] | undefined;
};

/** Port for injecting a Teacher LLM or offline rule generator into fine-tuning. */
export type KnowledgeTeacherPort = {
  propose(
    request: KnowledgeTeacherRequest
  ): KnowledgeTeacherProposal | Promise<KnowledgeTeacherProposal>;
};

export type KnowledgePackVerificationSeverity = "error" | "warning";

/** Diagnostic emitted by a KnowledgePack verifier (structurally compatible with Core's verifyKnowledgeBase). */
export type KnowledgePackVerificationIssue = {
  readonly code: string;
  readonly severity: KnowledgePackVerificationSeverity;
  readonly message: string;
  readonly packId?: string | undefined;
  readonly ruleId?: string | undefined;
  readonly relatedRuleId?: string | undefined;
  readonly predicate?: string | undefined;
  readonly attribute?: string | undefined;
  readonly action?: string | undefined;
};

/** Outcome of verifying a candidate KnowledgePack statically or in the Offline Engine. */
export type KnowledgePackVerificationResult = {
  readonly ok: boolean;
  readonly issues: readonly KnowledgePackVerificationIssue[];
};

/** Port for verifying a candidate KnowledgePack before stamping and export. */
export type KnowledgePackVerifierPort = (
  pack: KnowledgePack
) => KnowledgePackVerificationResult | Promise<KnowledgePackVerificationResult>;

export type KnowledgeFineTuneItemKind = "fact" | "lexicon" | "rule";

export type KnowledgeFineTuneRejectionStage = "schema" | "verification";

/** Malformed or verification-rejected proposal entry recorded instead of failing the run. */
export type KnowledgeFineTuneRejectedItem = {
  readonly kind: KnowledgeFineTuneItemKind;
  readonly stage: KnowledgeFineTuneRejectionStage;
  readonly index: number;
  readonly id?: string | undefined;
  readonly reason: string;
  readonly issues?: readonly KnowledgePackVerificationIssue[] | undefined;
  readonly raw: unknown;
};

/** Validated proposal entries that survived schema validation and verification. */
export type KnowledgeFineTuneAcceptedItems = {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly rules: readonly ConnectionRule[];
};

/** Input options for `fineTuneKnowledgePack`. */
export type KnowledgeFineTuneInput = {
  readonly basePack: KnowledgePack;
  readonly nextVersion: string;
  readonly environmentId?: string | undefined;
  readonly examples?: readonly KnowledgeFineTuneExample[] | undefined;
  readonly traces?: readonly KnowledgeFineTuneTrace[] | undefined;
  readonly teacher: KnowledgeTeacherPort;
  readonly verify?: KnowledgePackVerifierPort | undefined;
  readonly createdAtMs?: number | undefined;
};

/** Result of running `fineTuneKnowledgePack`. */
export type KnowledgeFineTuneResult = {
  readonly pack: KnowledgePack;
  readonly diff: KnowledgePackDiff;
  readonly accepted: KnowledgeFineTuneAcceptedItems;
  readonly rejected: readonly KnowledgeFineTuneRejectedItem[];
  readonly verified: boolean;
  readonly verificationIssues: readonly KnowledgePackVerificationIssue[];
};
