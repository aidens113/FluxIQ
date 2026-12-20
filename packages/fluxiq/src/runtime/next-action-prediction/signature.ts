import { createHash } from "node:crypto";
import type { JsonValue } from "../../core/index.ts";
import type {
  PredictionActionTemplate,
  PredictionIntentContext,
  PredictionMatchTier,
  PredictionSnapshotNode,
  PredictionStateSnapshot
} from "./types.ts";

/** Serializes JSON canonically with sorted object keys and omitted undefined properties. */
export function canonicalizePredictionJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "number" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizePredictionJson(item)).join(",")}]`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entryValue]) => entryValue !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries.map(([key, entryValue]) => `${JSON.stringify(key)}:${canonicalizePredictionJson(entryValue)}`).join(",")}}`;
  }
  return "null";
}

function sha256Hex(payload: string): string {
  return createHash("sha256").update(payload, "utf8").digest("hex");
}

function isSecretWrapper(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return "$secret" in record || record.secret === true;
}

function nonSecretNodeAttrs(node: PredictionSnapshotNode): Record<string, JsonValue> {
  if (!node.attrs) return {};
  const blocked = new Set(node.secretAttrNames ?? []);
  const clean: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(node.attrs)) {
    if (blocked.has(key)) continue;
    if (isSecretWrapper(value)) continue;
    clean[key] = value;
  }
  return clean;
}

function sortedDistinct(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

/**
 * Computes the coarse (incomplete/in-flight) state signature from route/screen discriminant,
 * sorted distinct available action tokens, and last node role/status.
 * Never reads secret attribute values, timestamps, or ephemeral view-local handles.
 */
export function computeCoarseStateSignature(snapshot: PredictionStateSnapshot): string {
  const actionTokens: string[] = [];
  for (const token of snapshot.availableActions ?? []) actionTokens.push(token);
  for (const node of snapshot.nodes ?? []) {
    for (const token of node.actions) actionTokens.push(token);
  }
  const canonical = canonicalizePredictionJson([
    "coarse",
    snapshot.routeDigest ?? "",
    sortedDistinct(actionTokens),
    snapshot.lastNodeRole ?? "",
    snapshot.lastNodeStatus ?? ""
  ]);
  return sha256Hex(canonical);
}

/**
 * Computes the settled structural state signature from route/screen discriminant and sorted
 * `(identityDigest, sortedActionNames, nonVolatileNonSecretAttrs)` tuples.
 */
export function computeSettledStateSignature(snapshot: PredictionStateSnapshot): string {
  const nodes = (snapshot.nodes ?? [])
    .map((node) => ({
      identityDigest: node.identityDigest,
      actions: sortedDistinct(node.actions),
      attrs: nonSecretNodeAttrs(node)
    }))
    .sort((left, right) => {
      const leftText = canonicalizePredictionJson(left);
      const rightText = canonicalizePredictionJson(right);
      return leftText < rightText ? -1 : leftText > rightText ? 1 : 0;
    });
  const canonical = canonicalizePredictionJson(["settled", snapshot.routeDigest ?? "", nodes]);
  return sha256Hex(canonical);
}

/**
 * Computes the bigram intent key from `[lastToolId, lastActionId, lastResultCode,
 * lastEffectApplied, claimedRole, priorIntentKey]`.
 */
export function computeIntentKey(intent: PredictionIntentContext): string {
  const canonical = canonicalizePredictionJson([
    "intent",
    intent.lastToolId ?? "",
    intent.lastActionId ?? "",
    intent.lastResultCode ?? "",
    intent.lastEffectApplied ?? null,
    intent.claimedRole ?? "",
    intent.priorIntentKey ?? ""
  ]);
  return sha256Hex(canonical);
}

/** Computes the unique storage key for a transition entry. */
export function computeTransitionKey(
  environmentId: string,
  matchTier: PredictionMatchTier,
  stateSignature: string,
  intentKey: string
): string {
  return sha256Hex(canonicalizePredictionJson(["transition", environmentId, matchTier, stateSignature, intentKey]));
}

/** Computes the canonical key identifying a predicted action template. */
export function computeActionKey(template: PredictionActionTemplate): string {
  return sha256Hex(canonicalizePredictionJson(["action", template.toolId, template.actionId ?? "", template.params]));
}
