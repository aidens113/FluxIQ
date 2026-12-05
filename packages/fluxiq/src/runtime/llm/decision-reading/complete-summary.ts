import type { JsonObject } from "../../../core/index.ts";

/**
 * When a `complete` decision already carries a nonblank top-level `summary`
 * (the wrapper summary offered first on every decision tool) and omits or
 * leaves blank `result.summary`, fill `result.summary` cleanly whenever the
 * completion schema declares `summary`.
 */
export function automationStudioLlmNormalizedCompleteDecision(
  decision: Record<string, unknown>,
  topLevelSummary: unknown,
  resolvedSummary: string,
  completionSchema?: JsonObject
): Record<string, unknown> {
  if (decision.kind !== "complete" || !isRecord(decision.result)) return decision;
  const current = decision.result.summary;
  if (current !== undefined && (typeof current !== "string" || current.trim().length > 0)) return decision;
  if (typeof topLevelSummary !== "string" || topLevelSummary.trim().length === 0) return decision;
  if (!completionAcceptsSummary(completionSchema)) return decision;
  return { ...decision, result: { ...decision.result, summary: resolvedSummary } };
}

function completionAcceptsSummary(completionSchema?: JsonObject): boolean {
  if (!isRecord(completionSchema)) return false;
  if (isRecord(completionSchema.properties) && Object.hasOwn(completionSchema.properties, "summary")) return true;
  return Array.isArray(completionSchema.required) && completionSchema.required.includes("summary");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
