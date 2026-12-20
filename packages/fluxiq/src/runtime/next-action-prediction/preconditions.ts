import { canonicalizePredictionJson } from "./signature.ts";
import type { PredictionPreconditions, PredictionStateSnapshot } from "./types.ts";

/** Result of checking transition preconditions against a settled state snapshot. */
export type PredictionPreconditionResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "route_mismatch" | "missing_node" | "ambiguous_node" | "action_not_offered" | "attr_contradiction";
      readonly identityDigest?: string;
    };

/**
 * Verifies that `preconditions` hold on `snapshot`: matching route digest when declared,
 * and every required `identityDigest` uniquely resolves, offers the required action, and
 * has non-contradicting declared attributes without relying on secret attributes.
 */
export function verifyPredictionPreconditions(
  preconditions: PredictionPreconditions,
  snapshot: PredictionStateSnapshot
): PredictionPreconditionResult {
  if (preconditions.routeDigest !== undefined && snapshot.routeDigest !== preconditions.routeDigest) {
    return { ok: false, reason: "route_mismatch" };
  }
  const nodes = snapshot.nodes ?? [];
  for (const required of preconditions.requiredNodes) {
    const matches = nodes.filter((node) => node.identityDigest === required.identityDigest);
    if (matches.length === 0) {
      return { ok: false, reason: "missing_node", identityDigest: required.identityDigest };
    }
    if (matches.length > 1) {
      return { ok: false, reason: "ambiguous_node", identityDigest: required.identityDigest };
    }
    const node = matches[0]!;
    if (required.action !== undefined && !node.actions.includes(required.action)) {
      return { ok: false, reason: "action_not_offered", identityDigest: required.identityDigest };
    }
    if (required.attrs !== undefined) {
      const secretNames = new Set(node.secretAttrNames ?? []);
      for (const [key, expected] of Object.entries(required.attrs)) {
        if (secretNames.has(key)) {
          return { ok: false, reason: "attr_contradiction", identityDigest: required.identityDigest };
        }
        if (!node.attrs || !(key in node.attrs)) {
          return { ok: false, reason: "attr_contradiction", identityDigest: required.identityDigest };
        }
        if (canonicalizePredictionJson(node.attrs[key]) !== canonicalizePredictionJson(expected)) {
          return { ok: false, reason: "attr_contradiction", identityDigest: required.identityDigest };
        }
      }
    }
  }
  return { ok: true };
}
