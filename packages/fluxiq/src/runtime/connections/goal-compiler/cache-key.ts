import { createHash } from "node:crypto";
import { serializeCanonicalJson } from "@fluxiq/contracts/connections";
import type { GoalInputSchema } from "./types.ts";

/** Normalizes natural-language goal phrasing by trimming and collapsing internal whitespace runs. */
export function normalizeGoalText(goalText: string): string {
  return goalText.trim().replace(/\s+/gu, " ");
}

/** Computes a deterministic canonical signature string for an optional FluxNode input schema. */
export function computeInputSchemaSignature(inputs?: GoalInputSchema): string {
  if (inputs === undefined) return "none";
  return serializeCanonicalJson(inputs);
}

/**
 * Computes a deterministic lowercase 64-character SHA-256 hex key over
 * `(normalizedGoalText, inputSchemaSignature)` using canonical JSON serialization.
 */
export function computeGoalCacheKey(
  goalText: string,
  inputSchemaSignatureOrInputs?: string | GoalInputSchema
): string {
  const normalizedGoal = normalizeGoalText(goalText);
  const inputSchemaSignature =
    typeof inputSchemaSignatureOrInputs === "string"
      ? inputSchemaSignatureOrInputs
      : computeInputSchemaSignature(inputSchemaSignatureOrInputs);
  const canonicalPayload = serializeCanonicalJson({
    goalText: normalizedGoal,
    inputSchemaSignature
  });
  return createHash("sha256").update(canonicalPayload, "utf8").digest("hex");
}
