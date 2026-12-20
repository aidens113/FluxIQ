import { computeActionKey, computeTransitionKey } from "./signature.ts";
import type {
  PredictionActionTemplate,
  PredictionAlternative,
  PredictionChoiceSource,
  PredictionEdit,
  PredictionMatchTier,
  PredictionPreconditions,
  PredictionTransitionEntry
} from "./types.ts";

/** Beta(1,1) initial confidence prior for newly seeded transitions and alternatives. */
export const PREDICTION_INITIAL_CONFIDENCE = 0.5;
/** Maximum competing alternative actions retained per transition entry. */
export const PREDICTION_MAX_ALTERNATIVES = 3;
/** Maximum recent edit entries retained in each transition entry's ring buffer. */
export const PREDICTION_MAX_RECENT_EDITS = 5;
/** Minimum hits required before a stronger alternative may overtake the primary prediction. */
export const PREDICTION_PROMOTION_MIN_HITS = 2;

function clampUnitInterval(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function updateRunningAverage(previousAvg: number, previousCount: number, sample: number | undefined): number {
  if (sample === undefined || !Number.isFinite(sample) || sample < 0) return previousAvg;
  if (previousCount <= 0) return sample;
  return (previousAvg * previousCount + sample) / (previousCount + 1);
}

function appendEdit(edits: readonly PredictionEdit[], edit: PredictionEdit): PredictionEdit[] {
  return [...edits, edit].slice(-PREDICTION_MAX_RECENT_EDITS);
}

function sortAlternatives(alternatives: readonly PredictionAlternative[]): PredictionAlternative[] {
  return [...alternatives].sort((left, right) => {
    if (right.ewmaConfidence !== left.ewmaConfidence) return right.ewmaConfidence - left.ewmaConfidence;
    if (right.hits !== left.hits) return right.hits - left.hits;
    return right.lastChosenAtMs - left.lastChosenAtMs;
  });
}

function refinePreconditions(
  preconditions: PredictionPreconditions,
  afterCoarseHash?: string,
  afterSettledHash?: string
): PredictionPreconditions {
  const nextCoarse = preconditions.expectedAfterCoarseHash ?? afterCoarseHash;
  const nextSettled = preconditions.expectedAfterSettledHash ?? afterSettledHash;
  if (nextCoarse === preconditions.expectedAfterCoarseHash && nextSettled === preconditions.expectedAfterSettledHash) {
    return preconditions;
  }
  return {
    ...(preconditions.routeDigest !== undefined ? { routeDigest: preconditions.routeDigest } : {}),
    requiredNodes: preconditions.requiredNodes,
    ...(nextCoarse !== undefined ? { expectedAfterCoarseHash: nextCoarse } : {}),
    ...(nextSettled !== undefined ? { expectedAfterSettledHash: nextSettled } : {})
  };
}

/** Input for creating a new Beta(1,1)-seeded transition entry. */
export type SeedPredictionEntryInput = {
  readonly environmentId: string;
  readonly matchTier: PredictionMatchTier;
  readonly stateSignature: string;
  readonly intentKey: string;
  readonly predictedAction: PredictionActionTemplate;
  readonly preconditions: PredictionPreconditions;
  readonly nowMs: number;
  readonly latencySavedMs?: number | undefined;
  readonly costSavedUsd?: number | undefined;
};

/** Seeds a new transition entry with conservative Beta(1,1) prior (`hits: 1, ewmaConfidence: 0.5`). */
export function seedPredictionEntry(input: SeedPredictionEntryInput): PredictionTransitionEntry {
  return {
    key: computeTransitionKey(input.environmentId, input.matchTier, input.stateSignature, input.intentKey),
    matchTier: input.matchTier,
    stateSignature: input.stateSignature,
    intentKey: input.intentKey,
    predictedAction: input.predictedAction,
    predictedActionKey: computeActionKey(input.predictedAction),
    preconditions: input.preconditions,
    stats: {
      hits: 1,
      misses: 0,
      overrides: 0,
      speculativeExecuted: 0,
      speculativeSucceeded: 0,
      ewmaConfidence: PREDICTION_INITIAL_CONFIDENCE,
      streak: 1,
      lastUpdatedAtMs: input.nowMs,
      avgLatencySavedMs: input.latencySavedMs !== undefined && input.latencySavedMs >= 0 ? input.latencySavedMs : 0,
      avgCostSavedUsd: input.costSavedUsd !== undefined && input.costSavedUsd >= 0 ? input.costSavedUsd : 0
    },
    alternatives: [],
    recentEdits: [],
    version: 1
  };
}

/** Records a confirmed hit, updating EWMA confidence, streak, savings averages, and expected post-state hashes. */
export function recordPredictionHit(
  entry: PredictionTransitionEntry,
  options: {
    readonly ewmaAlpha: number;
    readonly nowMs: number;
    readonly speculative?: boolean | undefined;
    readonly latencySavedMs?: number | undefined;
    readonly costSavedUsd?: number | undefined;
    readonly afterCoarseHash?: string | undefined;
    readonly afterSettledHash?: string | undefined;
  }
): PredictionTransitionEntry {
  const prevHits = entry.stats.hits;
  const prevSpecOk = entry.stats.speculativeSucceeded;
  const sampleCount = options.speculative ? prevSpecOk : prevHits;
  const nextConfidence = clampUnitInterval(entry.stats.ewmaConfidence * (1 - options.ewmaAlpha) + options.ewmaAlpha);
  return {
    ...entry,
    preconditions: refinePreconditions(entry.preconditions, options.afterCoarseHash, options.afterSettledHash),
    stats: {
      hits: prevHits + 1,
      misses: entry.stats.misses,
      overrides: entry.stats.overrides,
      speculativeExecuted: entry.stats.speculativeExecuted + (options.speculative ? 1 : 0),
      speculativeSucceeded: prevSpecOk + (options.speculative ? 1 : 0),
      ewmaConfidence: nextConfidence,
      streak: entry.stats.streak + 1,
      lastUpdatedAtMs: options.nowMs,
      avgLatencySavedMs: updateRunningAverage(entry.stats.avgLatencySavedMs, sampleCount, options.latencySavedMs),
      avgCostSavedUsd: updateRunningAverage(entry.stats.avgCostSavedUsd, sampleCount, options.costSavedUsd)
    }
  };
}

/** Result of applying an override observation (may promote the alternative to primary). */
export type PredictionOverrideResult = {
  readonly entry: PredictionTransitionEntry;
  readonly promoted: boolean;
};

/**
 * Records an observed action choice against an existing entry.
 * Decays the primary prediction, upserts and reinforces the chosen alternative, and promotes it
 * when `alt.ewmaConfidence > primary.ewmaConfidence && alt.hits >= 2`.
 */
export function recordPredictionOverride(
  entry: PredictionTransitionEntry,
  options: {
    readonly actualAction: PredictionActionTemplate;
    readonly source: PredictionChoiceSource;
    readonly ewmaAlpha: number;
    readonly nowMs: number;
    readonly afterCoarseHash?: string | undefined;
    readonly afterSettledHash?: string | undefined;
  }
): PredictionOverrideResult {
  const actualActionKey = computeActionKey(options.actualAction);
  if (actualActionKey === entry.predictedActionKey) {
    return {
      entry: recordPredictionHit(entry, {
        ewmaAlpha: options.ewmaAlpha,
        nowMs: options.nowMs,
        afterCoarseHash: options.afterCoarseHash,
        afterSettledHash: options.afterSettledHash
      }),
      promoted: false
    };
  }
  const overrides = entry.stats.overrides + 1;
  const decayedPrimaryConfidence = clampUnitInterval(entry.stats.ewmaConfidence * (1 - options.ewmaAlpha));
  const existingIndex = entry.alternatives.findIndex((alt) => alt.actionKey === actualActionKey);
  let reinforcedAlt: PredictionAlternative;
  const remainingAlts: PredictionAlternative[] = [];
  if (existingIndex >= 0) {
    const existing = entry.alternatives[existingIndex]!;
    reinforcedAlt = {
      actionKey: existing.actionKey,
      action: options.actualAction,
      hits: existing.hits + 1,
      ewmaConfidence: clampUnitInterval(existing.ewmaConfidence * (1 - options.ewmaAlpha) + options.ewmaAlpha),
      lastChosenAtMs: options.nowMs
    };
    for (const [index, alt] of entry.alternatives.entries()) {
      if (index !== existingIndex) remainingAlts.push(alt);
    }
  } else {
    reinforcedAlt = {
      actionKey: actualActionKey,
      action: options.actualAction,
      hits: 1,
      ewmaConfidence: PREDICTION_INITIAL_CONFIDENCE,
      lastChosenAtMs: options.nowMs
    };
    remainingAlts.push(...entry.alternatives);
  }
  const shouldPromote = reinforcedAlt.ewmaConfidence > decayedPrimaryConfidence && reinforcedAlt.hits >= PREDICTION_PROMOTION_MIN_HITS;
  if (shouldPromote) {
    const demotedPrimary: PredictionAlternative = {
      actionKey: entry.predictedActionKey,
      action: entry.predictedAction,
      hits: entry.stats.hits,
      ewmaConfidence: decayedPrimaryConfidence,
      lastChosenAtMs: entry.stats.lastUpdatedAtMs
    };
    const nextAlternatives = sortAlternatives([demotedPrimary, ...remainingAlts]).slice(0, PREDICTION_MAX_ALTERNATIVES);
    const edit: PredictionEdit = {
      atMs: options.nowMs,
      source: options.source,
      fromActionKey: entry.predictedActionKey,
      toActionKey: reinforcedAlt.actionKey,
      reason: "override_promoted"
    };
    return {
      entry: {
        ...entry,
        predictedAction: reinforcedAlt.action,
        predictedActionKey: reinforcedAlt.actionKey,
        stats: {
          hits: reinforcedAlt.hits,
          misses: entry.stats.misses,
          overrides,
          speculativeExecuted: entry.stats.speculativeExecuted,
          speculativeSucceeded: entry.stats.speculativeSucceeded,
          ewmaConfidence: reinforcedAlt.ewmaConfidence,
          streak: 1,
          lastUpdatedAtMs: options.nowMs,
          avgLatencySavedMs: entry.stats.avgLatencySavedMs,
          avgCostSavedUsd: entry.stats.avgCostSavedUsd
        },
        alternatives: nextAlternatives,
        recentEdits: appendEdit(entry.recentEdits, edit),
        version: entry.version + 1
      },
      promoted: true
    };
  }
  const nextAlternatives = sortAlternatives([reinforcedAlt, ...remainingAlts]).slice(0, PREDICTION_MAX_ALTERNATIVES);
  return {
    entry: {
      ...entry,
      stats: {
        hits: entry.stats.hits,
        misses: entry.stats.misses,
        overrides,
        speculativeExecuted: entry.stats.speculativeExecuted,
        speculativeSucceeded: entry.stats.speculativeSucceeded,
        ewmaConfidence: decayedPrimaryConfidence,
        streak: 0,
        lastUpdatedAtMs: options.nowMs,
        avgLatencySavedMs: entry.stats.avgLatencySavedMs,
        avgCostSavedUsd: entry.stats.avgCostSavedUsd
      },
      alternatives: nextAlternatives
    },
    promoted: false
  };
}

/** Records a miss or unexpected post-state, multiplying confidence by `decayOnMiss`. */
export function recordPredictionMiss(
  entry: PredictionTransitionEntry,
  options: {
    readonly decayOnMiss: number;
    readonly nowMs: number;
    readonly source?: PredictionChoiceSource;
    readonly speculative?: boolean;
  }
): PredictionTransitionEntry {
  const nextConfidence = clampUnitInterval(entry.stats.ewmaConfidence * options.decayOnMiss);
  const edit: PredictionEdit = {
    atMs: options.nowMs,
    source: options.source ?? "llm",
    fromActionKey: entry.predictedActionKey,
    toActionKey: entry.predictedActionKey,
    reason: "miss_decay"
  };
  return {
    ...entry,
    stats: {
      hits: entry.stats.hits,
      misses: entry.stats.misses + 1,
      overrides: entry.stats.overrides,
      speculativeExecuted: entry.stats.speculativeExecuted + (options.speculative ? 1 : 0),
      speculativeSucceeded: entry.stats.speculativeSucceeded,
      ewmaConfidence: nextConfidence,
      streak: 0,
      lastUpdatedAtMs: options.nowMs,
      avgLatencySavedMs: entry.stats.avgLatencySavedMs,
      avgCostSavedUsd: entry.stats.avgCostSavedUsd
    },
    recentEdits: appendEdit(entry.recentEdits, edit)
  };
}

/** Applies a manual replacement of `predictedAction`, incrementing `version` and recording a `manual_edit` entry. */
export function applyManualPredictionEdit(
  entry: PredictionTransitionEntry,
  newAction: PredictionActionTemplate,
  nowMs: number
): PredictionTransitionEntry {
  const nextActionKey = computeActionKey(newAction);
  const edit: PredictionEdit = {
    atMs: nowMs,
    source: "manual",
    fromActionKey: entry.predictedActionKey,
    toActionKey: nextActionKey,
    reason: "manual_edit"
  };
  return {
    ...entry,
    predictedAction: newAction,
    predictedActionKey: nextActionKey,
    stats: {
      ...entry.stats,
      streak: nextActionKey === entry.predictedActionKey ? entry.stats.streak : 0,
      lastUpdatedAtMs: nowMs
    },
    alternatives: entry.alternatives.filter((alt) => alt.actionKey !== nextActionKey),
    recentEdits: appendEdit(entry.recentEdits, edit),
    version: entry.version + 1
  };
}
