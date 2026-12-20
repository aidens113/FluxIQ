import type { EnvironmentAction, EnvironmentPrepareHint } from "@fluxiq/contracts/environment-nodes";
import type { FluxNodePredictionMode, FluxNodePredictionSummary } from "@fluxiq/contracts/fluxnode";
import type { JsonObject, JsonValue } from "../../core/index.ts";

/** Policy thresholds controlling prediction learning, hints, speculation, and retention. */
export type PredictionPolicyConfig = {
  readonly minConfidence: number;
  readonly minObservations: number;
  readonly ewmaAlpha: number;
  readonly decayOnMiss: number;
  readonly prepMinConfidence: number;
  readonly maxEntries: number;
  readonly ttlMs: number;
  readonly allowInExplore: boolean;
};

/** Tier of state signature used to key and retrieve a transition entry. */
export type PredictionMatchTier = "settled" | "coarse";

/** Source that produced an observed action choice or manual edit. */
export type PredictionChoiceSource = "llm" | "flow" | "manual";

/** Reason recorded in an entry's recent-edit ring buffer. */
export type PredictionEditReason = "override_promoted" | "miss_decay" | "manual_edit";

/** Structural view of one node for state signature hashing and precondition verification. */
export type PredictionSnapshotNode = {
  readonly identityDigest: string;
  readonly actions: readonly string[];
  /** Non-volatile, non-secret declared structural attributes. */
  readonly attrs?: Readonly<Record<string, JsonValue>>;
  /** Attribute names marked secret; excluded defensively from signatures and preconditions. */
  readonly secretAttrNames?: readonly string[];
  /** Optional role token used when computing coarse signatures. */
  readonly role?: string;
};

/** State snapshot used for coarse in-flight lookup or settled precondition checks. */
export type PredictionStateSnapshot = {
  readonly routeDigest?: string;
  readonly lastNodeRole?: string;
  readonly lastNodeStatus?: string;
  readonly availableActions?: readonly string[];
  readonly nodes?: readonly PredictionSnapshotNode[];
  readonly incomplete?: boolean;
};

/** Bigram intent context derived from the immediately preceding action and result. */
export type PredictionIntentContext = {
  readonly lastToolId?: string;
  readonly lastActionId?: string;
  readonly lastResultCode?: string;
  readonly lastEffectApplied?: boolean;
  readonly claimedRole?: string;
  readonly priorIntentKey?: string;
};

/** Parameterized action template with no raw secret values or ephemeral view-local handles. */
export type PredictionActionTemplate = {
  readonly toolId: string;
  readonly actionId?: string;
  /** Values parameterized as `{ $input: name }`, `{ $ref: nodeIdentityDigest }`, or `{ $literal: json }`. */
  readonly params: JsonObject;
};

/** One required node precondition verified against a settled state snapshot. */
export type PredictionRequiredNode = {
  readonly identityDigest: string;
  readonly action?: string;
  readonly attrs?: Readonly<Record<string, JsonValue>>;
};

/** Structural preconditions and expected post-state hashes for a transition entry. */
export type PredictionPreconditions = {
  readonly routeDigest?: string;
  readonly requiredNodes: readonly PredictionRequiredNode[];
  readonly expectedAfterCoarseHash?: string;
  readonly expectedAfterSettledHash?: string;
};

/** Mutable-free view of confidence and outcome statistics for one transition entry. */
export type PredictionStats = {
  readonly hits: number;
  readonly misses: number;
  readonly overrides: number;
  readonly speculativeExecuted: number;
  readonly speculativeSucceeded: number;
  readonly ewmaConfidence: number;
  readonly streak: number;
  readonly lastUpdatedAtMs: number;
  readonly avgLatencySavedMs: number;
  readonly avgCostSavedUsd: number;
};

/** Competing action observed at the same state and intent key. */
export type PredictionAlternative = {
  readonly actionKey: string;
  readonly action: PredictionActionTemplate;
  readonly hits: number;
  readonly ewmaConfidence: number;
  readonly lastChosenAtMs: number;
};

/** One recorded promotion, miss decay, or manual edit on a transition entry. */
export type PredictionEdit = {
  readonly atMs: number;
  readonly source: PredictionChoiceSource;
  readonly fromActionKey: string;
  readonly toActionKey: string;
  readonly reason: PredictionEditReason;
};

/** Persisted transition entry mapping `(environmentId, matchTier, stateSignature, intentKey)` to a predicted action. */
export type PredictionTransitionEntry = {
  readonly key: string;
  readonly matchTier: PredictionMatchTier;
  readonly stateSignature: string;
  readonly intentKey: string;
  readonly predictedAction: PredictionActionTemplate;
  readonly predictedActionKey: string;
  readonly preconditions: PredictionPreconditions;
  readonly stats: PredictionStats;
  readonly alternatives: readonly PredictionAlternative[];
  readonly recentEdits: readonly PredictionEdit[];
  readonly version: number;
};

/** Lookup query against a prediction transition store. */
export type PredictionLookupQuery = {
  readonly projectId: string;
  readonly taskId: string;
  readonly environmentId: string;
  readonly coarseStateSignature?: string | undefined;
  readonly settledStateSignature?: string | undefined;
  readonly intentKey: string;
  readonly ttlMs?: number | undefined;
  readonly nowMs?: number | undefined;
};

/** Result of looking up a prediction entry across settled and coarse tiers. */
export type PredictionLookupResult = {
  readonly entry: PredictionTransitionEntry;
  readonly matchTier: PredictionMatchTier;
};

/** Write request for upserting or replacing a prediction entry under retention limits. */
export type PredictionWriteRequest = {
  readonly projectId: string;
  readonly taskId: string;
  readonly entry: PredictionTransitionEntry;
  readonly maxEntries: number;
  readonly ttlMs: number;
  readonly nowMs?: number;
};

/** Storage port consumed by the pure prediction runtime. */
export type PredictionStorePort = {
  lookup(query: PredictionLookupQuery): Promise<PredictionLookupResult | undefined>;
  upsert(input: PredictionWriteRequest): Promise<PredictionTransitionEntry>;
  get(projectId: string, taskId: string, key: string): Promise<PredictionTransitionEntry | undefined>;
  put(input: PredictionWriteRequest): Promise<PredictionTransitionEntry>;
  delete(projectId: string, taskId: string, key: string): Promise<boolean>;
  reset(projectId: string, taskId: string): Promise<void>;
  list(projectId: string, taskId: string, options?: { readonly ttlMs?: number; readonly nowMs?: number }): Promise<PredictionTransitionEntry[]>;
  drained(): Promise<void>;
};

/** Mutable per-run prediction telemetry counters and estimated savings. */
export type PredictionRunMetrics = {
  totalDecisions: number;
  predicted: number;
  hits: number;
  misses: number;
  overrides: number;
  editsPromoted: number;
  speculativeExecuted: number;
  speculativeSucceeded: number;
  speculativeFallbacks: number;
  prepHintsEmitted: number;
  estimatedLlmCallsSaved: number;
  estimatedLatencySavedMs: number;
  estimatedCostSavedUsd: number;
};

/** Input evaluated by the fail-closed speculative execution safety gate. */
export type PredictionSafetyInput = {
  readonly action: Pick<EnvironmentAction, "lasting" | "consequences" | "returns" | "speculative">;
  /** Must be explicitly `false` for `returns: "data"` actions without `speculative: true`. */
  readonly mutates?: boolean | undefined;
  readonly declaredConsequences?: readonly string[] | undefined;
  readonly hasSecretParamOrAttr?: boolean | undefined;
  readonly stats: Pick<PredictionStats, "ewmaConfidence" | "hits">;
  readonly policy: Pick<PredictionPolicyConfig, "minConfidence" | "minObservations">;
  readonly inCooldown: boolean;
};

/** Result of resolving a parameterized action template for execution. */
export type PredictionTemplateResolution =
  | {
      readonly ok: true;
      readonly params: JsonObject;
      readonly targetIdentityDigests: readonly string[];
    }
  | {
      readonly ok: false;
      readonly reason: "secret_bound" | "missing_input" | "unresolved_ref" | "invalid_binding";
      readonly param?: string;
    };

/** Action candidate cleared for speculative execution without calling the model. */
export type PredictionSpeculativeCandidate = {
  readonly entryKey: string;
  readonly matchTier: PredictionMatchTier;
  readonly stateSignature: string;
  readonly intentKey: string;
  readonly predictedActionKey: string;
  readonly action: {
    readonly toolId: string;
    readonly actionId?: string;
    readonly params: JsonObject;
  };
  readonly confidence: number;
  readonly expectedAfterCoarseHash?: string;
  readonly expectedAfterSettledHash?: string;
};

/** Resolver returning safety metadata for a predicted action template, or undefined when unavailable. */
export type PredictionSafetyResolver = (
  action: PredictionActionTemplate
) => Omit<PredictionSafetyInput, "stats" | "policy" | "inCooldown"> | undefined;

/** Resolver converting a parameterized template into concrete call arguments for the live view. */
export type PredictionTemplateResolver = (template: PredictionActionTemplate) => PredictionTemplateResolution;

/** Optional extra metadata when recording an observed action choice. */
export type PredictionRecordActualOptions = {
  readonly afterCoarseHash?: string;
  readonly afterSettledHash?: string;
  readonly secretParamNames?: readonly string[];
  readonly isSecretParamName?: (name: string) => boolean;
};

/** Outcome reported after a speculative execution settles. */
export type PredictionSpeculativeOutcomeInput = {
  readonly entryKey: string;
  readonly succeeded: boolean;
  readonly unexpectedPostState?: boolean;
  readonly personNeeded?: boolean;
  readonly afterCoarseHash?: string;
  readonly afterSettledHash?: string;
  readonly latencySavedMs?: number;
  readonly costSavedUsd?: number;
};

/** Construction options for a per-run prediction controller. */
export type PredictionControllerOptions = {
  readonly mode: FluxNodePredictionMode;
  readonly policy?: Partial<PredictionPolicyConfig>;
  readonly store: PredictionStorePort;
  readonly environmentId: string;
  readonly taskId: string;
  readonly projectId: string;
  readonly isExploreMode?: boolean;
  readonly emitPrepareHint?: (hint: EnvironmentPrepareHint) => void | Promise<void>;
  readonly now?: () => number;
  readonly hintTtlMs?: number;
};

/** Stateful per-run coordinator bridging prediction lookup, hints, safety checks, learning, and metrics. */
export type PredictionController = {
  readonly effectiveMode: FluxNodePredictionMode;
  onStateProgress(
    coarseSnapshot: PredictionStateSnapshot,
    intent: PredictionIntentContext
  ): Promise<PredictionLookupResult | undefined>;
  trySpeculate(
    settledSnapshot: PredictionStateSnapshot,
    intent: PredictionIntentContext,
    safetyResolver: PredictionSafetyResolver,
    resolveTemplate: PredictionTemplateResolver
  ): Promise<PredictionSpeculativeCandidate | null>;
  recordActualChoice(
    settledSnapshot: PredictionStateSnapshot,
    intent: PredictionIntentContext,
    actualTemplate: PredictionActionTemplate,
    source: PredictionChoiceSource,
    latencySavedMs?: number,
    costSavedUsd?: number,
    options?: PredictionRecordActualOptions
  ): Promise<PredictionTransitionEntry | undefined>;
  recordSpeculativeOutcome(
    outcome: PredictionSpeculativeOutcomeInput
  ): Promise<PredictionTransitionEntry | undefined>;
  getSummary(): FluxNodePredictionSummary;
  flush(): Promise<void>;
};
