import type { FluxNodePredictionSummary } from "@fluxiq/contracts/fluxnode";

const BY_ANSWER = new WeakMap<object, FluxNodePredictionSummary>();
const BY_OWNER_ATTEMPT = new WeakMap<object, Map<string, FluxNodePredictionSummary>>();

/**
 * Records a finished attempt's prediction telemetry summary in memory without
 * mutating the closed attempt answer contract. Keyed weakly on `owner` and
 * `answer` so unused records are reclaimed automatically.
 */
export function attachPredictionSummary(
  owner: object,
  attemptId: string | undefined,
  answer: object | undefined,
  summary: FluxNodePredictionSummary | undefined
): void {
  if (!summary) return;
  if (answer !== undefined) BY_ANSWER.set(answer, summary);
  if (attemptId === undefined) return;
  let attempts = BY_OWNER_ATTEMPT.get(owner);
  if (!attempts) {
    attempts = new Map<string, FluxNodePredictionSummary>();
    BY_OWNER_ATTEMPT.set(owner, attempts);
  }
  attempts.set(attemptId, summary);
}

/**
 * Reads and removes the prediction telemetry summary recorded for an attempt,
 * ensuring per-owner maps do not retain finished runs.
 */
export function takePredictionSummary(
  owner: object,
  attemptId: string | undefined,
  answer: object | undefined
): FluxNodePredictionSummary | undefined {
  const attempts = BY_OWNER_ATTEMPT.get(owner);
  if (attemptId !== undefined && attempts) {
    const found = attempts.get(attemptId);
    if (found !== undefined) {
      attempts.delete(attemptId);
      if (attempts.size === 0) BY_OWNER_ATTEMPT.delete(owner);
      if (answer !== undefined) BY_ANSWER.delete(answer);
      return found;
    }
  }
  if (answer !== undefined) {
    const found = BY_ANSWER.get(answer);
    if (found !== undefined) {
      BY_ANSWER.delete(answer);
      return found;
    }
  }
  return undefined;
}
