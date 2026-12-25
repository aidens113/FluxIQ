import { z } from "zod";

export const FAILURE_KINDS = [
  "invalid_input",
  "missing_prerequisite",
  "permission_denied",
  "conflict",
  "unavailable",
  "timeout",
  "stale_target",
  "duplicate_result",
  "partial_completion",
  "rate_limited",
  "unclassified_fault"
] as const;

/** Canonical domain-neutral classification of an action or transition failure. */
export const failureKindSchema = z.enum(FAILURE_KINDS);

export type FailureKind = z.infer<typeof failureKindSchema>;
