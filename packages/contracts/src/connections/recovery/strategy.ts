import { z } from "zod";

export const RECOVERY_STRATEGIES = [
  "retry_direct",
  "backoff_and_retry",
  "refresh_and_recheck",
  "reconcile_state",
  "compensate_prior",
  "wait_for_condition",
  "resolve_prerequisite",
  "escalate_to_person"
] as const;

/** Domain-neutral recovery actions available when an execution step fails. */
export const recoveryStrategySchema = z.enum(RECOVERY_STRATEGIES);

export type RecoveryStrategy = z.infer<typeof recoveryStrategySchema>;
