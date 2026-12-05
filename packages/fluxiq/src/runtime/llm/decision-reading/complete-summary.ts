import type { JsonObject } from "../../../core/index.ts";

/**
 * Normalizes two safe shapes on a `complete` decision:
 * 1. When a nonblank top-level `summary` is present and `result.summary` is omitted/blank
 *    while the completion schema declares `summary`, fill `result.summary`.
 * 2. When `processing` was written flat (`{ where, columns, ... }` with `why` beside it on
 *    `decision` or inside `processing`), wrap it into `{ process: { ... }, why }`.
 */
export function automationStudioLlmNormalizedCompleteDecision(
  decision: Record<string, unknown>,
  topLevelSummary: unknown,
  resolvedSummary: string,
  completionSchema?: JsonObject
): Record<string, unknown> {
  if (decision.kind !== "complete") return decision;
  let next = normalizeFlatProcessing(decision);
  if (!isRecord(next.result)) return next;
  const current = next.result.summary;
  if (current !== undefined && (typeof current !== "string" || current.trim().length > 0)) return next;
  if (typeof topLevelSummary !== "string" || topLevelSummary.trim().length === 0) return next;
  if (!completionAcceptsSummary(completionSchema)) return next;
  next = { ...next, result: { ...next.result, summary: resolvedSummary } };
  return next;
}

function normalizeFlatProcessing(decision: Record<string, unknown>): Record<string, unknown> {
  if (!isRecord(decision.processing) || Object.hasOwn(decision.processing, "process")) return decision;
  const why = typeof decision.processing.why === "string"
    ? decision.processing.why
    : typeof decision.why === "string"
      ? decision.why
      : undefined;
  if (why === undefined) return decision;
  const { why: _innerWhy, ...process } = decision.processing;
  const { why: _outerWhy, ...rest } = decision;
  return { ...rest, processing: { process, why } };
}

function completionAcceptsSummary(completionSchema?: JsonObject): boolean {
  if (!isRecord(completionSchema)) return false;
  if (isRecord(completionSchema.properties) && Object.hasOwn(completionSchema.properties, "summary")) return true;
  return Array.isArray(completionSchema.required) && completionSchema.required.includes("summary");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
