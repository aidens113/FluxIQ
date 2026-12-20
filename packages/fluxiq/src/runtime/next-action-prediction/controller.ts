import type { EnvironmentPrepareHint } from "@fluxiq/contracts/environment-nodes";
import { createPredictionRunMetrics, toFluxNodePredictionSummary } from "./metrics.ts";
import { mergePredictionPolicy, resolveEffectivePredictionMode } from "./policy.ts";
import { verifyPredictionPreconditions } from "./preconditions.ts";
import { isSpeculativeExecutionAllowed } from "./safety.ts";
import {
  computeActionKey,
  computeCoarseStateSignature,
  computeIntentKey,
  computeSettledStateSignature,
  computeTransitionKey
} from "./signature.ts";
import {
  extractTemplateRequiredNodes,
  extractTemplateTargetDigests,
  hasSecretTemplateParam
} from "./template.ts";
import type {
  PredictionActionTemplate,
  PredictionChoiceSource,
  PredictionController,
  PredictionControllerOptions,
  PredictionIntentContext,
  PredictionLookupResult,
  PredictionRecordActualOptions,
  PredictionSafetyResolver,
  PredictionSpeculativeCandidate,
  PredictionSpeculativeOutcomeInput,
  PredictionStateSnapshot,
  PredictionTemplateResolver,
  PredictionTransitionEntry
} from "./types.ts";
import {
  recordPredictionHit,
  recordPredictionMiss,
  recordPredictionOverride,
  seedPredictionEntry
} from "./updater.ts";

/** Default lifetime attached to emitted advisory prepare hints when not overridden. */
export const DEFAULT_PREPARE_HINT_TTL_MS = 30_000;

type PendingPrediction = {
  readonly entry: PredictionTransitionEntry;
  readonly stateSignature: string;
  readonly intentKey: string;
  readonly matchTier: "settled" | "coarse";
};

function cooldownPairKey(stateSignature: string, intentKey: string): string {
  return `${stateSignature}\0${intentKey}`;
}

function predictedActionLabel(action: PredictionActionTemplate): string {
  return action.actionId ? `${action.toolId}.${action.actionId}` : action.toolId;
}

function buildHintId(sequence: number, nowMs: number): string {
  return `pred_hint_${String(nowMs)}_${String(sequence)}`;
}

/**
 * Creates a stateful per-run next-action prediction controller.
 * Respects `off`, `shadow`, `speculate_prep`, and `speculate_exec`, enforces
 * `allowInExplore: false`, keeps prepare hints strictly non-blocking, and tracks
 * in-round cooldowns after speculative misses.
 */
export function createNextActionPredictionController(options: PredictionControllerOptions): PredictionController {
  const policy = mergePredictionPolicy(options.policy);
  const effectiveMode = resolveEffectivePredictionMode(options.mode, policy, options.isExploreMode ?? false);
  const now = options.now ?? (() => Date.now());
  const hintTtlMs = options.hintTtlMs ?? DEFAULT_PREPARE_HINT_TTL_MS;
  const metrics = createPredictionRunMetrics();
  const cooldown = new Set<string>();
  const activeSpeculations = new Map<string, PredictionTransitionEntry>();
  const pendingWrites = new Set<Promise<unknown>>();
  let pendingPrediction: PendingPrediction | undefined;
  let hintSequence = 0;

  function trackWrite<T>(work: Promise<T>): Promise<T> {
    pendingWrites.add(work);
    const done = () => {
      pendingWrites.delete(work);
    };
    work.then(done, done);
    return work;
  }

  function emitPrepareHintNonBlocking(found: PredictionLookupResult, nowMs: number): void {
    if (!options.emitPrepareHint) return;
    hintSequence += 1;
    const includeParams = !hasSecretTemplateParam(found.entry.predictedAction);
    const hint: EnvironmentPrepareHint = {
      hintId: buildHintId(hintSequence, nowMs),
      taskId: options.taskId,
      predictedAction: predictedActionLabel(found.entry.predictedAction),
      targetIdentityDigests: extractTemplateTargetDigests(found.entry.predictedAction),
      ...(includeParams ? { params: found.entry.predictedAction.params } : {}),
      confidence: found.entry.stats.ewmaConfidence,
      matchTier: found.matchTier,
      expiresAtMs: nowMs + hintTtlMs
    };
    metrics.prepHintsEmitted += 1;
    try {
      void Promise.resolve(options.emitPrepareHint(hint)).catch(() => {
        /* best-effort: advisory prepare hint must never delay or fail a step */
      });
    } catch {
      /* best-effort: advisory prepare hint must never delay or fail a step */
    }
  }

  async function onStateProgress(
    coarseSnapshot: PredictionStateSnapshot,
    intent: PredictionIntentContext
  ): Promise<PredictionLookupResult | undefined> {
    if (effectiveMode === "off") return undefined;
    const nowMs = now();
    const coarseStateSignature = computeCoarseStateSignature(coarseSnapshot);
    const settledStateSignature = coarseSnapshot.incomplete ? undefined : computeSettledStateSignature(coarseSnapshot);
    const intentKey = computeIntentKey(intent);
    const found = await options.store.lookup({
      projectId: options.projectId,
      taskId: options.taskId,
      environmentId: options.environmentId,
      coarseStateSignature,
      settledStateSignature,
      intentKey,
      ttlMs: policy.ttlMs,
      nowMs
    });
    pendingPrediction = found
      ? {
          entry: found.entry,
          stateSignature: found.entry.stateSignature,
          intentKey,
          matchTier: found.matchTier
        }
      : undefined;
    if (
      found &&
      (effectiveMode === "speculate_prep" || effectiveMode === "speculate_exec") &&
      found.entry.stats.ewmaConfidence >= policy.prepMinConfidence
    ) {
      emitPrepareHintNonBlocking(found, nowMs);
    }
    return found;
  }

  async function trySpeculate(
    settledSnapshot: PredictionStateSnapshot,
    intent: PredictionIntentContext,
    safetyResolver: PredictionSafetyResolver,
    resolveTemplate: PredictionTemplateResolver
  ): Promise<PredictionSpeculativeCandidate | null> {
    if (effectiveMode !== "speculate_exec") return null;
    const nowMs = now();
    const settledStateSignature = computeSettledStateSignature(settledSnapshot);
    const intentKey = computeIntentKey(intent);
    if (cooldown.has(cooldownPairKey(settledStateSignature, intentKey))) return null;
    const found = await options.store.lookup({
      projectId: options.projectId,
      taskId: options.taskId,
      environmentId: options.environmentId,
      settledStateSignature,
      intentKey,
      ttlMs: policy.ttlMs,
      nowMs
    });
    if (!found || found.matchTier !== "settled") return null;
    const inCooldown = cooldown.has(found.entry.key) || cooldown.has(cooldownPairKey(found.entry.stateSignature, found.entry.intentKey));
    if (inCooldown) return null;
    const safetyContext = safetyResolver(found.entry.predictedAction);
    if (!safetyContext) return null;
    const allowed = isSpeculativeExecutionAllowed({
      ...safetyContext,
      stats: found.entry.stats,
      policy,
      inCooldown
    });
    if (!allowed) return null;
    if (!verifyPredictionPreconditions(found.entry.preconditions, settledSnapshot).ok) return null;
    const resolved = resolveTemplate(found.entry.predictedAction);
    if (!resolved.ok) return null;
    activeSpeculations.set(found.entry.key, found.entry);
    pendingPrediction = {
      entry: found.entry,
      stateSignature: found.entry.stateSignature,
      intentKey,
      matchTier: found.matchTier
    };
    return {
      entryKey: found.entry.key,
      matchTier: found.matchTier,
      stateSignature: found.entry.stateSignature,
      intentKey,
      predictedActionKey: found.entry.predictedActionKey,
      action: {
        toolId: found.entry.predictedAction.toolId,
        ...(found.entry.predictedAction.actionId !== undefined ? { actionId: found.entry.predictedAction.actionId } : {}),
        params: resolved.params
      },
      confidence: found.entry.stats.ewmaConfidence,
      ...(found.entry.preconditions.expectedAfterCoarseHash !== undefined
        ? { expectedAfterCoarseHash: found.entry.preconditions.expectedAfterCoarseHash }
        : {}),
      ...(found.entry.preconditions.expectedAfterSettledHash !== undefined
        ? { expectedAfterSettledHash: found.entry.preconditions.expectedAfterSettledHash }
        : {})
    };
  }

  async function upsertTierEntry(
    matchTier: "settled" | "coarse",
    stateSignature: string,
    intentKey: string,
    settledSnapshot: PredictionStateSnapshot,
    actualTemplate: PredictionActionTemplate,
    source: PredictionChoiceSource,
    nowMs: number,
    latencySavedMs?: number,
    costSavedUsd?: number,
    recordOptions?: PredictionRecordActualOptions
  ): Promise<{ readonly entry: PredictionTransitionEntry; readonly existed: boolean; readonly matched: boolean; readonly promoted: boolean }> {
    const key = computeTransitionKey(options.environmentId, matchTier, stateSignature, intentKey);
    const existing = await options.store.get(options.projectId, options.taskId, key);
    const actualActionKey = computeActionKey(actualTemplate);
    let nextEntry: PredictionTransitionEntry;
    let matched = false;
    let promoted = false;
    if (!existing) {
      nextEntry = seedPredictionEntry({
        environmentId: options.environmentId,
        matchTier,
        stateSignature,
        intentKey,
        predictedAction: actualTemplate,
        preconditions: {
          ...(settledSnapshot.routeDigest !== undefined ? { routeDigest: settledSnapshot.routeDigest } : {}),
          requiredNodes: matchTier === "settled" ? extractTemplateRequiredNodes(actualTemplate) : [],
          ...(recordOptions?.afterCoarseHash !== undefined ? { expectedAfterCoarseHash: recordOptions.afterCoarseHash } : {}),
          ...(recordOptions?.afterSettledHash !== undefined ? { expectedAfterSettledHash: recordOptions.afterSettledHash } : {})
        },
        nowMs,
        latencySavedMs,
        costSavedUsd
      });
    } else if (existing.predictedActionKey === actualActionKey) {
      matched = true;
      nextEntry = recordPredictionHit(existing, {
        ewmaAlpha: policy.ewmaAlpha,
        nowMs,
        latencySavedMs,
        costSavedUsd,
        afterCoarseHash: recordOptions?.afterCoarseHash,
        afterSettledHash: recordOptions?.afterSettledHash
      });
    } else {
      const result = recordPredictionOverride(existing, {
        actualAction: actualTemplate,
        source,
        ewmaAlpha: policy.ewmaAlpha,
        nowMs,
        afterCoarseHash: recordOptions?.afterCoarseHash,
        afterSettledHash: recordOptions?.afterSettledHash
      });
      nextEntry = result.entry;
      promoted = result.promoted;
    }
    const stored = await trackWrite(
      options.store.upsert({
        projectId: options.projectId,
        taskId: options.taskId,
        entry: nextEntry,
        maxEntries: policy.maxEntries,
        ttlMs: policy.ttlMs,
        nowMs
      })
    );
    return { entry: stored, existed: existing !== undefined, matched, promoted };
  }

  async function recordActualChoice(
    settledSnapshot: PredictionStateSnapshot,
    intent: PredictionIntentContext,
    actualTemplate: PredictionActionTemplate,
    source: PredictionChoiceSource,
    latencySavedMs?: number,
    costSavedUsd?: number,
    recordOptions?: PredictionRecordActualOptions
  ): Promise<PredictionTransitionEntry | undefined> {
    if (effectiveMode === "off") return undefined;
    const nowMs = now();
    const pending = pendingPrediction;
    pendingPrediction = undefined;
    metrics.totalDecisions += 1;
    if (hasSecretTemplateParam(actualTemplate, recordOptions?.secretParamNames, recordOptions?.isSecretParamName)) {
      return undefined;
    }
    const settledStateSignature = computeSettledStateSignature(settledSnapshot);
    const coarseStateSignature = computeCoarseStateSignature(settledSnapshot);
    const intentKey = computeIntentKey(intent);
    const actualActionKey = computeActionKey(actualTemplate);
    const settledResult = await upsertTierEntry(
      "settled",
      settledStateSignature,
      intentKey,
      settledSnapshot,
      actualTemplate,
      source,
      nowMs,
      latencySavedMs,
      costSavedUsd,
      recordOptions
    );
    const coarseResult = await upsertTierEntry(
      "coarse",
      coarseStateSignature,
      intentKey,
      settledSnapshot,
      actualTemplate,
      source,
      nowMs,
      latencySavedMs,
      costSavedUsd,
      recordOptions
    );
    if (pending) {
      metrics.predicted += 1;
      if (pending.entry.predictedActionKey === actualActionKey) metrics.hits += 1;
      else metrics.overrides += 1;
    } else if (settledResult.existed) {
      metrics.predicted += 1;
      if (settledResult.matched) metrics.hits += 1;
      else metrics.overrides += 1;
    }
    if (settledResult.promoted || coarseResult.promoted) {
      metrics.editsPromoted += (settledResult.promoted ? 1 : 0) + (coarseResult.promoted ? 1 : 0);
    }
    return settledResult.entry;
  }

  async function recordSpeculativeOutcome(
    outcome: PredictionSpeculativeOutcomeInput
  ): Promise<PredictionTransitionEntry | undefined> {
    if (effectiveMode === "off") return undefined;
    const nowMs = now();
    const existing = activeSpeculations.get(outcome.entryKey) ?? (await options.store.get(options.projectId, options.taskId, outcome.entryKey));
    activeSpeculations.delete(outcome.entryKey);
    pendingPrediction = undefined;
    if (!existing) return undefined;
    metrics.totalDecisions += 1;
    metrics.predicted += 1;
    metrics.speculativeExecuted += 1;
    const postStateMismatch =
      (existing.preconditions.expectedAfterSettledHash !== undefined &&
        outcome.afterSettledHash !== undefined &&
        existing.preconditions.expectedAfterSettledHash !== outcome.afterSettledHash) ||
      (existing.preconditions.expectedAfterCoarseHash !== undefined &&
        outcome.afterCoarseHash !== undefined &&
        existing.preconditions.expectedAfterCoarseHash !== outcome.afterCoarseHash);
    const isCleanSuccess = outcome.succeeded && !outcome.unexpectedPostState && !outcome.personNeeded && !postStateMismatch;
    let nextEntry: PredictionTransitionEntry;
    if (isCleanSuccess) {
      metrics.hits += 1;
      metrics.speculativeSucceeded += 1;
      metrics.estimatedLlmCallsSaved += 1;
      if (outcome.latencySavedMs !== undefined && Number.isFinite(outcome.latencySavedMs) && outcome.latencySavedMs > 0) {
        metrics.estimatedLatencySavedMs += outcome.latencySavedMs;
      }
      if (outcome.costSavedUsd !== undefined && Number.isFinite(outcome.costSavedUsd) && outcome.costSavedUsd > 0) {
        metrics.estimatedCostSavedUsd += outcome.costSavedUsd;
      }
      nextEntry = recordPredictionHit(existing, {
        ewmaAlpha: policy.ewmaAlpha,
        nowMs,
        speculative: true,
        latencySavedMs: outcome.latencySavedMs,
        costSavedUsd: outcome.costSavedUsd,
        afterCoarseHash: outcome.afterCoarseHash,
        afterSettledHash: outcome.afterSettledHash
      });
    } else {
      metrics.misses += 1;
      metrics.speculativeFallbacks += 1;
      cooldown.add(existing.key);
      cooldown.add(cooldownPairKey(existing.stateSignature, existing.intentKey));
      nextEntry = recordPredictionMiss(existing, {
        decayOnMiss: policy.decayOnMiss,
        nowMs,
        speculative: true
      });
    }
    return await trackWrite(
      options.store.upsert({
        projectId: options.projectId,
        taskId: options.taskId,
        entry: nextEntry,
        maxEntries: policy.maxEntries,
        ttlMs: policy.ttlMs,
        nowMs
      })
    );
  }

  function getSummary() {
    return toFluxNodePredictionSummary(effectiveMode, metrics);
  }

  async function flush(): Promise<void> {
    while (pendingWrites.size > 0) await Promise.allSettled([...pendingWrites]);
    await options.store.drained();
  }

  return {
    effectiveMode,
    onStateProgress,
    trySpeculate,
    recordActualChoice,
    recordSpeculativeOutcome,
    getSummary,
    flush
  };
}
