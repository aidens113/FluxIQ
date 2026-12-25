import {
  conceptLexiconEntrySchema,
  FAILURE_KINDS,
  knowledgeFactSchema,
  LIFECYCLE_STATES,
  RECOVERY_STRATEGIES,
  RETRY_SAFETY_LEVELS,
  TERMINAL_LIFECYCLE_STATES
} from "../../../packages/contracts/src/connections.ts";
import type {
  ConceptLexiconEntry,
  FailureKind,
  KnowledgeFact,
  KnowledgeLayer,
  LexiconPartOfSpeech,
  LifecycleState,
  Polarity,
  RecoveryStrategy,
  RetrySafety
} from "../../../packages/contracts/src/connections.ts";
import {
  filterDomainNeutralFacts,
  filterDomainNeutralLexicon
} from "../dataset-assembly/index.ts";
import { filterCyclicIsAFacts } from "./is-a-cycle-filter.ts";

export const ERROR_RECOVERY_LIFECYCLE_SOURCE = "fluxiq-error-recovery-lifecycle-ontology" as const;
export const ERROR_RECOVERY_LIFECYCLE_LICENSE = "Apache-2.0" as const;

type BinaryFactTuple = readonly [predicate: string, subject: string, object: string];
type TernaryFactTuple = readonly [predicate: string, arg0: string, arg1: string, arg2: string];
type LexiconTuple = readonly [
  concept: string,
  polarity: Polarity,
  pos: LexiconPartOfSpeech,
  surfaceForms: readonly string[],
  synonyms?: readonly string[]
];

const NON_TERMINAL_LIFECYCLE_STATES: readonly LifecycleState[] = LIFECYCLE_STATES.filter(
  (state) => !TERMINAL_LIFECYCLE_STATES.includes(state)
);

const FAILURE_CLASSIFICATION_IS_A: readonly (readonly [FailureKind, string])[] = [
  ["invalid_input", "permanent_failure"],
  ["permission_denied", "permanent_failure"],
  ["unavailable", "transient_failure"],
  ["timeout", "transient_failure"],
  ["rate_limited", "transient_failure"],
  ["missing_prerequisite", "state_mismatch_failure"],
  ["conflict", "state_mismatch_failure"],
  ["stale_target", "state_mismatch_failure"],
  ["duplicate_result", "state_mismatch_failure"],
  ["partial_completion", "state_mismatch_failure"]
];

const FAILURE_DEFAULT_RETRY_SAFETY: readonly (readonly [FailureKind, RetrySafety])[] = [
  ["invalid_input", "never"],
  ["missing_prerequisite", "never"],
  ["permission_denied", "never"],
  ["conflict", "reconcile_first"],
  ["unavailable", "safe"],
  ["timeout", "reconcile_first"],
  ["stale_target", "reconcile_first"],
  ["duplicate_result", "reconcile_first"],
  ["partial_completion", "reconcile_first"],
  ["rate_limited", "safe"],
  ["unclassified_fault", "reconcile_first"]
];

const FAILURE_RECOVERY_MAP: readonly (readonly [FailureKind, readonly RecoveryStrategy[]])[] = [
  ["invalid_input", ["escalate_to_person"]],
  ["missing_prerequisite", ["resolve_prerequisite"]],
  ["permission_denied", ["escalate_to_person"]],
  ["conflict", ["reconcile_state"]],
  ["unavailable", ["wait_for_condition", "backoff_and_retry"]],
  ["timeout", ["reconcile_state"]],
  ["stale_target", ["refresh_and_recheck"]],
  ["duplicate_result", ["reconcile_state"]],
  ["partial_completion", ["reconcile_state", "compensate_prior"]],
  ["rate_limited", ["backoff_and_retry"]],
  ["unclassified_fault", ["escalate_to_person"]]
];

const COMPENSATING_ACTION_PAIRS: readonly (readonly [string, string])[] = [
  ["create", "delete"],
  ["open", "close"],
  ["lock", "unlock"],
  ["enable", "disable"],
  ["subscribe", "unsubscribe"],
  ["pause", "resume"],
  ["assign", "unassign"],
  ["archive", "restore"],
  ["approve", "reject"],
  ["connect", "disconnect"]
];

const LIFECYCLE_TRANSITIONS: readonly (readonly [LifecycleState, LifecycleState, string])[] = [
  ["absent", "draft", "create"],
  ["absent", "pending", "submit"],
  ["absent", "active", "create"],
  ["draft", "pending", "submit"],
  ["draft", "active", "activate"],
  ["draft", "cancelled", "cancel"],
  ["draft", "deleted", "delete"],
  ["pending", "active", "approve"],
  ["pending", "failed", "reject"],
  ["pending", "cancelled", "cancel"],
  ["pending", "expired", "expire"],
  ["active", "suspended", "pause"],
  ["suspended", "active", "resume"],
  ["active", "completed", "complete"],
  ["active", "failed", "fail"],
  ["active", "cancelled", "cancel"],
  ["active", "expired", "expire"],
  ["active", "archived", "archive"],
  ["completed", "archived", "archive"],
  ["failed", "pending", "retry"],
  ["failed", "archived", "archive"],
  ["cancelled", "draft", "reopen"],
  ["cancelled", "archived", "archive"],
  ["expired", "pending", "renew"],
  ["expired", "archived", "archive"],
  ["archived", "active", "restore"],
  ["archived", "deleted", "delete"]
];

const IS_A_TAXONOMY: readonly (readonly [string, string])[] = [
  ["failure_kind", "recovery_concept"],
  ["retry_safety_level", "recovery_concept"],
  ["recovery_strategy", "recovery_concept"],
  ["transient_failure", "failure_kind"],
  ["permanent_failure", "failure_kind"],
  ["state_mismatch_failure", "failure_kind"],
  ["lifecycle_state", "lifecycle_concept"],
  ["terminal_lifecycle_state", "lifecycle_state"],
  ["non_terminal_lifecycle_state", "lifecycle_state"],
  ["lifecycle_action", "lifecycle_concept"],
  ["reversible_lifecycle_action", "lifecycle_action"],
  ["destructive_lifecycle_action", "lifecycle_action"],
  ["idempotent_recovery_strategy", "recovery_strategy"],
  ["state_repair_strategy", "recovery_strategy"],
  ["escalation_strategy", "recovery_strategy"],
  ["consistent_state", "lifecycle_concept"],
  ["inconsistent_state", "lifecycle_concept"],
  ["known_outcome", "recovery_concept"],
  ["unknown_outcome", "recovery_concept"],
  ["idempotency_conflict", "recovery_concept"],
  ["invalid_transition", "recovery_concept"],
  ["blocked_action", "recovery_concept"],
  ["validation_rejection", "recovery_concept"],
  ["partial_state_snapshot", "recovery_concept"],
  ["fresh_snapshot", "recovery_concept"],
  ["state_observation", "recovery_concept"],
  ["retry_wait_interval", "recovery_concept"],
  ["condition_check", "recovery_concept"],
  ["fault_summary", "recovery_concept"],
  ["stale_target_resolved", "recovery_concept"],
  ["rate_limit_recovered", "recovery_concept"],
  ["service_available", "recovery_concept"],
  ["retry_direct", "idempotent_recovery_strategy"],
  ["backoff_and_retry", "idempotent_recovery_strategy"],
  ["refresh_and_recheck", "state_repair_strategy"],
  ["reconcile_state", "state_repair_strategy"],
  ["compensate_prior", "state_repair_strategy"],
  ["resolve_prerequisite", "state_repair_strategy"],
  ["wait_for_condition", "idempotent_recovery_strategy"],
  ["escalate_to_person", "escalation_strategy"],
  ["delete", "destructive_lifecycle_action"],
  ["open", "reversible_lifecycle_action"],
  ["close", "reversible_lifecycle_action"],
  ["lock", "reversible_lifecycle_action"],
  ["unlock", "reversible_lifecycle_action"],
  ["enable", "reversible_lifecycle_action"],
  ["disable", "reversible_lifecycle_action"],
  ["subscribe", "reversible_lifecycle_action"],
  ["unsubscribe", "reversible_lifecycle_action"],
  ["pause", "reversible_lifecycle_action"],
  ["resume", "reversible_lifecycle_action"],
  ["assign", "reversible_lifecycle_action"],
  ["unassign", "reversible_lifecycle_action"],
  ["archive", "reversible_lifecycle_action"],
  ["restore", "reversible_lifecycle_action"],
  ["connect", "reversible_lifecycle_action"],
  ["disconnect", "reversible_lifecycle_action"],
  ["create", "lifecycle_action"],
  ["approve", "lifecycle_action"],
  ["reject", "lifecycle_action"]
];

const MUTUALLY_DISJOINT_GROUPS: readonly (readonly string[])[] = [
  ["transient_failure", "permanent_failure", "state_mismatch_failure"],
  ["safe", "reconcile_first", "never"],
  ["terminal_lifecycle_state", "non_terminal_lifecycle_state"],
  [...LIFECYCLE_STATES],
  ["consistent_state", "inconsistent_state"],
  ["known_outcome", "unknown_outcome"],
  ["reversible_lifecycle_action", "destructive_lifecycle_action"],
  ["idempotent_recovery_strategy", "state_repair_strategy", "escalation_strategy"]
];

const RELATIONAL_FACTS: readonly BinaryFactTuple[] = [
  // Retry safety & recovery opposites
  ["opposite_of", "safe", "never"],
  ["opposite_of", "consistent_state", "inconsistent_state"],
  ["opposite_of", "known_outcome", "unknown_outcome"],
  ["opposite_of", "terminal_lifecycle_state", "non_terminal_lifecycle_state"],
  ["opposite_of", "active", "suspended"],
  ["opposite_of", "completed", "failed"],

  // Ordering across lifecycle progression and recovery phases
  ["precedes", "absent", "draft"],
  ["precedes", "draft", "pending"],
  ["precedes", "pending", "active"],
  ["precedes", "active", "completed"],
  ["precedes", "completed", "archived"],
  ["precedes", "archived", "deleted"],
  ["precedes", "refresh_and_recheck", "retry_direct"],
  ["precedes", "reconcile_state", "compensate_prior"],
  ["precedes", "resolve_prerequisite", "retry_direct"],
  ["precedes", "wait_for_condition", "backoff_and_retry"],

  // Causal links from canonical FailureKinds
  ["causes", "timeout", "unknown_outcome"],
  ["causes", "unclassified_fault", "unknown_outcome"],
  ["causes", "partial_completion", "inconsistent_state"],
  ["causes", "duplicate_result", "idempotency_conflict"],
  ["causes", "stale_target", "conflict"],
  ["causes", "rate_limited", "unavailable"],
  ["causes", "missing_prerequisite", "invalid_transition"],
  ["causes", "permission_denied", "blocked_action"],
  ["causes", "invalid_input", "validation_rejection"],
  ["causes", "compensate_prior", "consistent_state"],
  ["causes", "reconcile_state", "known_outcome"],

  // Prevention links: failures that forbid blind direct retry
  ["prevents", "invalid_input", "retry_direct"],
  ["prevents", "missing_prerequisite", "retry_direct"],
  ["prevents", "permission_denied", "retry_direct"],
  ["prevents", "timeout", "retry_direct"],
  ["prevents", "partial_completion", "retry_direct"],
  ["prevents", "stale_target", "retry_direct"],
  ["prevents", "rate_limited", "retry_direct"],
  ["prevents", "duplicate_result", "retry_direct"],
  ["prevents", "conflict", "retry_direct"],
  ["prevents", "deleted", "resume"],
  ["prevents", "expired", "approve"],
  ["prevents", "cancelled", "complete"],

  // Prerequisites & enablement for recovery strategies and lifecycle transitions
  ["requires", "backoff_and_retry", "retry_wait_interval"],
  ["requires", "refresh_and_recheck", "fresh_snapshot"],
  ["requires", "reconcile_state", "state_observation"],
  ["requires", "compensate_prior", "compensating_action"],
  ["requires", "resolve_prerequisite", "missing_prerequisite"],
  ["requires", "wait_for_condition", "condition_check"],
  ["requires", "escalate_to_person", "fault_summary"],
  ["requires", "resume", "suspended"],
  ["requires", "restore", "archived"],
  ["requires", "approve", "pending"],
  ["requires", "reject", "pending"],
  ["enables", "refresh_and_recheck", "stale_target_resolved"],
  ["enables", "reconcile_state", "consistent_state"],
  ["enables", "compensate_prior", "consistent_state"],
  ["enables", "backoff_and_retry", "rate_limit_recovered"],
  ["enables", "wait_for_condition", "service_available"],
  ["enables", "resolve_prerequisite", "action_execution"],
  ["enables", "create", "active"],
  ["enables", "archive", "restore"]
];

const TERNARY_FACTS: readonly TernaryFactTuple[] = LIFECYCLE_TRANSITIONS.map(
  ([fromState, toState, actionClass]) => ["lifecycle_transition", fromState, toState, actionClass]
);

const LEXICON_SPECS: readonly LexiconTuple[] = [
  // FailureKinds (all 11)
  ["invalid_input", "negative", "phrase", ["invalid input", "bad input", "malformed input"]],
  ["missing_prerequisite", "negative", "phrase", ["missing prerequisite", "unmet precondition", "prerequisite missing"]],
  ["permission_denied", "negative", "phrase", ["permission denied", "access denied", "unauthorized", "forbidden"]],
  ["conflict", "negative", "noun", ["conflict", "state conflict", "version conflict"]],
  ["unavailable", "negative", "adjective", ["unavailable", "service unavailable", "temporarily unavailable"]],
  ["timeout", "negative", "noun", ["timeout", "timed out", "deadline exceeded"]],
  ["stale_target", "negative", "phrase", ["stale target", "outdated reference", "target changed"]],
  ["duplicate_result", "negative", "phrase", ["duplicate result", "already applied", "duplicate submission"]],
  ["partial_completion", "negative", "phrase", ["partial completion", "partially completed", "half applied"]],
  ["rate_limited", "negative", "phrase", ["rate limited", "throttled", "too many requests"]],
  ["unclassified_fault", "negative", "phrase", ["unclassified fault", "unknown fault", "unexpected failure"]],

  // RetrySafety (all 3)
  ["safe", "positive", "phrase", ["safe to retry", "retry safe"]],
  ["reconcile_first", "neutral", "phrase", ["reconcile first", "verify state before retry", "check outcome first"]],
  ["never", "negative", "phrase", ["never retry", "do not retry", "unsafe to retry"]],

  // RecoveryStrategies (all 8)
  ["retry_direct", "neutral", "phrase", ["retry direct", "direct retry", "immediate retry"]],
  ["backoff_and_retry", "neutral", "phrase", ["backoff and retry", "exponential backoff", "delayed retry"]],
  ["refresh_and_recheck", "neutral", "phrase", ["refresh and recheck", "reload state and recheck"]],
  ["reconcile_state", "neutral", "phrase", ["reconcile state", "verify actual outcome", "sync state"]],
  ["compensate_prior", "neutral", "phrase", ["compensate prior", "undo prior step", "run compensating action"]],
  ["wait_for_condition", "neutral", "phrase", ["wait for condition", "await readiness"]],
  ["resolve_prerequisite", "neutral", "phrase", ["resolve prerequisite", "satisfy precondition"]],
  ["escalate_to_person", "neutral", "phrase", ["escalate to person", "manual escalation", "request human review"]],

  // LifecycleStates (all 11)
  ["absent", "neutral", "adjective", ["absent", "does not exist", "not yet created"]],
  ["draft", "neutral", "noun", ["draft", "draft state", "unsaved draft"]],
  ["pending", "neutral", "adjective", ["pending", "awaiting processing", "queued pending"]],
  ["active", "positive", "adjective", ["active", "active state", "currently active"]],
  ["suspended", "neutral", "adjective", ["suspended", "paused state", "temporarily halted"]],
  ["completed", "positive", "adjective", ["completed", "finished state", "done state"]],
  ["failed", "negative", "adjective", ["failed", "failed state", "terminated with error"]],
  ["cancelled", "negative", "adjective", ["cancelled", "canceled", "aborted"]],
  ["expired", "negative", "adjective", ["expired", "past expiry", "lapsed"]],
  ["archived", "neutral", "adjective", ["archived", "cold archived", "retained archive"]],
  ["deleted", "negative", "adjective", ["deleted", "removed permanently", "purged"]],

  // Compensating action verbs (all 20)
  ["create", "positive", "verb", ["create", "create item", "initialize"]],
  ["delete", "negative", "verb", ["delete", "permanently delete", "remove permanently"]],
  ["open", "neutral", "verb", ["open", "open entity"]],
  ["close", "neutral", "verb", ["close", "close entity"]],
  ["lock", "neutral", "verb", ["lock", "acquire mutex"]],
  ["unlock", "neutral", "verb", ["unlock", "release mutex"]],
  ["enable", "positive", "verb", ["enable", "turn on", "activate feature"]],
  ["disable", "negative", "verb", ["disable", "turn off", "deactivate feature"]],
  ["subscribe", "positive", "verb", ["subscribe", "opt in", "follow updates"]],
  ["unsubscribe", "negative", "verb", ["unsubscribe", "opt out", "stop updates"]],
  ["pause", "neutral", "verb", ["pause", "halt temporarily"]],
  ["resume", "positive", "verb", ["resume", "continue execution"]],
  ["assign", "neutral", "verb", ["assign", "allocate owner"]],
  ["unassign", "neutral", "verb", ["unassign", "remove owner"]],
  ["archive", "neutral", "verb", ["archive", "move to archive"]],
  ["restore", "positive", "verb", ["restore", "unarchive", "recover item"]],
  ["approve", "positive", "verb", ["approve", "grant approval"]],
  ["reject", "negative", "verb", ["reject", "deny approval"]],
  ["connect", "positive", "verb", ["connect", "establish connection"]],
  ["disconnect", "negative", "verb", ["disconnect", "sever connection"]]
];

export type ErrorRecoveryLifecycleOntologyOptions = {
  readonly layer?: KnowledgeLayer;
};

export type ErrorRecoveryLifecycleOntologyStats = {
  readonly conceptCount: number;
  readonly factCount: number;
  readonly failureKinds: number;
  readonly retrySafetyLevels: number;
  readonly recoveryStrategies: number;
  readonly lifecycleStates: number;
  readonly compensatingPairs: number;
  readonly lifecycleTransitions: number;
  readonly disjointFacts: number;
  readonly lexiconEntries: number;
};

export type ErrorRecoveryLifecycleOntologyResult = {
  readonly facts: readonly KnowledgeFact[];
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stats: ErrorRecoveryLifecycleOntologyStats;
};

/** Single-word surface forms stay conservatively capped at `<= 0.75` to curb polysemy collisions. */
function lexiconMatchWeight(forms: readonly string[]): number {
  return forms.some((form) => !form.trim().includes(" ")) ? 0.75 : 0.95;
}

/**
 * Deterministically builds the strictly permissive (`Apache-2.0`) domain-neutral L1
 * Error, Recovery & Lifecycle ontology covering all 11 `FailureKind`s, 3 `RetrySafety`
 * levels, 8 `RecoveryStrategy` values, 11 `LifecycleState`s, 27 canonical transitions,
 * and 10 bidirectional `compensating_action` pairs.
 */
export function buildErrorRecoveryLifecycleOntology(
  options: ErrorRecoveryLifecycleOntologyOptions = {}
): ErrorRecoveryLifecycleOntologyResult {
  const layer = options.layer ?? "l1_global";
  const rawFacts: KnowledgeFact[] = [];
  const rawLexicon: ConceptLexiconEntry[] = [];
  const seenFactIds = new Set<string>();
  const concepts = new Set<string>();

  const pushFact = (
    id: string,
    predicate: string,
    values: readonly (string | boolean)[]
  ): void => {
    if (seenFactIds.has(id)) return;
    seenFactIds.add(id);
    for (const value of values) {
      if (typeof value === "string") concepts.add(value);
    }
    rawFacts.push(
      knowledgeFactSchema.parse({
        id,
        predicate,
        args: values.map((value) => ({ kind: "literal", value })),
        layer,
        evidenceGrade: "promoted",
        source: ERROR_RECOVERY_LIFECYCLE_SOURCE,
        license: ERROR_RECOVERY_LIFECYCLE_LICENSE
      })
    );
  };

  for (const [child, parent] of IS_A_TAXONOMY) {
    pushFact(`l1.erlc.is_a.${child}.${parent}`, "is_a", [child, parent]);
  }
  for (const [kind, category] of FAILURE_CLASSIFICATION_IS_A) {
    pushFact(`l1.erlc.is_a.${kind}.${category}`, "is_a", [kind, category]);
  }
  for (const kind of FAILURE_KINDS) {
    pushFact(`l1.erlc.is_a.${kind}.failure_kind`, "is_a", [kind, "failure_kind"]);
  }
  for (const level of RETRY_SAFETY_LEVELS) {
    pushFact(`l1.erlc.is_a.${level}.retry_safety_level`, "is_a", [level, "retry_safety_level"]);
  }
  for (const strategy of RECOVERY_STRATEGIES) {
    pushFact(`l1.erlc.is_a.${strategy}.recovery_strategy`, "is_a", [strategy, "recovery_strategy"]);
  }
  for (const state of TERMINAL_LIFECYCLE_STATES) {
    pushFact(`l1.erlc.is_a.${state}.terminal_lifecycle_state`, "is_a", [state, "terminal_lifecycle_state"]);
    pushFact(`l1.erlc.terminal_state.${state}`, "terminal_state", [state, true]);
  }
  for (const state of NON_TERMINAL_LIFECYCLE_STATES) {
    pushFact(`l1.erlc.is_a.${state}.non_terminal_lifecycle_state`, "is_a", [state, "non_terminal_lifecycle_state"]);
    pushFact(`l1.erlc.terminal_state.${state}`, "terminal_state", [state, false]);
  }

  for (const [kind, safety] of FAILURE_DEFAULT_RETRY_SAFETY) {
    pushFact(`l1.erlc.retry_safety.${kind}.${safety}`, "retry_safety", [kind, safety]);
  }
  for (const [kind, strategies] of FAILURE_RECOVERY_MAP) {
    for (const strategy of strategies) {
      pushFact(`l1.erlc.recovery_strategy.${kind}.${strategy}`, "recovery_strategy", [kind, strategy]);
    }
  }

  for (const [forward, inverse] of COMPENSATING_ACTION_PAIRS) {
    pushFact(`l1.erlc.compensating_action.${forward}.${inverse}`, "compensating_action", [forward, inverse]);
    pushFact(`l1.erlc.compensating_action.${inverse}.${forward}`, "compensating_action", [inverse, forward]);
    pushFact(`l1.erlc.opposite_of.${forward}.${inverse}`, "opposite_of", [forward, inverse]);
  }

  let disjointFacts = 0;
  for (const group of MUTUALLY_DISJOINT_GROUPS) {
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const left = group[i];
        const right = group[j];
        if (left === undefined || right === undefined) continue;
        const id = `l1.erlc.disjoint_with.${left}.${right}`;
        if (!seenFactIds.has(id)) {
          pushFact(id, "disjoint_with", [left, right]);
          disjointFacts += 1;
        }
      }
    }
  }

  for (const [predicate, subject, object] of RELATIONAL_FACTS) {
    pushFact(`l1.erlc.${predicate}.${subject}.${object}`, predicate, [subject, object]);
  }
  for (const [predicate, fromState, toState, actionClass] of TERNARY_FACTS) {
    pushFact(`l1.erlc.${predicate}.${fromState}.${toState}.${actionClass}`, predicate, [fromState, toState, actionClass]);
  }

  for (const [concept, polarity, partOfSpeech, surfaceForms, synonyms] of LEXICON_SPECS) {
    const cleanSurfaceForms = surfaceForms.filter((form) => form.trim().length >= 2);
    const cleanSynonyms = synonyms !== undefined ? synonyms.filter((form) => form.trim().length >= 2) : [];
    if (cleanSurfaceForms.length === 0) continue;
    const allForms = [...cleanSurfaceForms, ...cleanSynonyms];

    rawLexicon.push(
      conceptLexiconEntrySchema.parse({
        id: `l1.erlc.lex.${concept}`,
        concept,
        surfaceForms: [...cleanSurfaceForms],
        polarity,
        partOfSpeech,
        layer,
        evidenceGrade: "linguistic_hypothesis",
        matchWeight: lexiconMatchWeight(allForms),
        ...(cleanSynonyms.length > 0 ? { synonyms: [...cleanSynonyms] } : {}),
        source: ERROR_RECOVERY_LIFECYCLE_SOURCE,
        license: ERROR_RECOVERY_LIFECYCLE_LICENSE
      })
    );
  }

  const neutralFacts = filterDomainNeutralFacts(rawFacts);
  const acyclicFacts = filterCyclicIsAFacts(neutralFacts.kept);
  const neutralLexicon = filterDomainNeutralLexicon(rawLexicon);

  return {
    facts: acyclicFacts.keptFacts,
    lexicon: neutralLexicon.kept,
    stats: {
      conceptCount: concepts.size,
      factCount: acyclicFacts.keptFacts.length,
      failureKinds: FAILURE_KINDS.length,
      retrySafetyLevels: RETRY_SAFETY_LEVELS.length,
      recoveryStrategies: RECOVERY_STRATEGIES.length,
      lifecycleStates: LIFECYCLE_STATES.length,
      compensatingPairs: COMPENSATING_ACTION_PAIRS.length,
      lifecycleTransitions: LIFECYCLE_TRANSITIONS.length,
      disjointFacts,
      lexiconEntries: neutralLexicon.kept.length
    }
  };
}
