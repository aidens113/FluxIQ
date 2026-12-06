// The one schedule every wait for a failing model is taken from (`./limits.ts`):
// a call's own retries (`./decision.ts`), a decision or a check that got no
// answer, replies that could not be used, and a round that got none of them.

import { automationStudioExplicitSetting } from "../../run-settings/index.ts";
import { AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS } from "./limits.ts";

/**
 * The wait before asking again, where `earlier` failures in a row came before
 * this one: the base, doubled for each, up to the longest single wait. `jitter`
 * is a draw in [0, 1] that spreads it (`jitterRatio`); absent, the schedule
 * exactly. A run's own base and longest wait (`deadlines.modelSilence`) replace
 * Core's. Only the delay: how many times a model is asked is never bounded here.
 */
export function automationStudioLlmModelWaitMs(earlier: number, jitter?: number): number {
  const limits = AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS;
  const baseMs = automationStudioExplicitSetting<number>("deadlines.modelSilence.baseMs") ?? limits.baseWaitMs;
  const longestMs = Math.max(baseMs, automationStudioExplicitSetting<number>("deadlines.modelSilence.capMs") ?? limits.longestWaitMs);
  const count = Number.isFinite(earlier) && earlier > 0 ? Math.floor(earlier) : 0;
  // `2 ** count` overflows to Infinity for a large count, and the smaller of that and the longest is the longest.
  const scheduledMs = Math.min(longestMs, baseMs * 2 ** count);
  const spread = limits.jitterRatio * unit(jitter);
  const addedMs = scheduledMs * (1 + spread);
  return Math.round(addedMs <= longestMs ? addedMs : scheduledMs * (1 - spread));
}

/**
 * The longest single wait there is: Core's, or the run's own where it set a longer
 * one. A provider that asks for longer than this is not slept on (`./decision.ts`).
 */
export function automationStudioLlmModelLongestWaitMs(): number {
  return Math.max(AUTOMATION_STUDIO_LLM_PROVIDER_RETRY_LIMITS.longestWaitMs, automationStudioExplicitSetting<number>("deadlines.modelSilence.capMs") ?? 0);
}

/** A draw held to [0, 1]; nothing, or nonsense, is no spread. */
function unit(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}
