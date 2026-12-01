/**
 * The thresholds an environment's identity uses when it declares none, taken
 * from the downstream web resolver that applies them to today's scorer
 * (FluxIQWebExtension, `apps/extension/src/content/identity/score.ts`).
 */
export const ENVIRONMENT_NODE_IDENTITY_DEFAULTS = {
  /** Least normalized score for "the same node": `TARGET_SCORE_FLOOR`, score.ts:137. */
  sameNodeAt: 0.35,
  /** A runner-up this close to the best means ambiguous: `TARGET_SCORE_MARGIN`, score.ts:146. */
  ambiguousWithin: 0.2
} as const;
