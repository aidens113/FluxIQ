/** The thresholds an environment's identity uses when it declares none: calibrated defaults. */
export const ENVIRONMENT_NODE_IDENTITY_DEFAULTS = {
  /** Least normalized score for "the same node". */
  sameNodeAt: 0.35,
  /** A runner-up this close to the best means ambiguous. */
  ambiguousWithin: 0.2
} as const;
