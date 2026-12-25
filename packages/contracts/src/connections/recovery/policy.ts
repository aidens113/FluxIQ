import { z } from "zod";
import { actionSafetyLevelSchema } from "../rules/index.ts";
import { failureKindSchema } from "./failure-kind.ts";
import type { FailureKind } from "./failure-kind.ts";
import { retrySafetySchema } from "./retry-safety.ts";
import { recoveryStrategySchema } from "./strategy.ts";

/** Failures whose post-action state cannot be assumed unchanged without inspecting environment state. */
export const UNCERTAIN_OUTCOME_FAILURES: readonly FailureKind[] = [
  "timeout",
  "partial_completion",
  "unclassified_fault"
] as const;

const UNCERTAIN_OUTCOME_FAILURE_SET = new Set<FailureKind>(UNCERTAIN_OUTCOME_FAILURES);

export const recoveryPolicyInputSchema = z
  .object({
    failureKind: failureKindSchema,
    actionSafety: actionSafetyLevelSchema,
    retrySafety: retrySafetySchema,
    hasCompensatingAction: z.boolean().optional(),
    canReconcileState: z.boolean().optional()
  })
  .strict();

export type RecoveryPolicyInput = z.infer<typeof recoveryPolicyInputSchema>;

export const recoveryPolicyDecisionSchema = z
  .object({
    strategy: recoveryStrategySchema,
    allowAutoRetry: z.boolean(),
    requiresReconciliation: z.boolean(),
    reason: z.string().min(1)
  })
  .strict();

export type RecoveryPolicyDecision = z.infer<typeof recoveryPolicyDecisionSchema>;

/**
 * Pure deterministic recovery policy resolver.
 *
 * Hard safety invariant: never auto-retry a `lasting` action or any action whose
 * `retrySafety !== "safe"` on `timeout`, `partial_completion`, or `unclassified_fault` —
 * always route strictly to `reconcile_state` or `escalate_to_person`.
 */
export function resolveRecoveryPolicy(rawInput: RecoveryPolicyInput): RecoveryPolicyDecision {
  const input = recoveryPolicyInputSchema.parse(rawInput);
  const { failureKind, actionSafety, retrySafety, hasCompensatingAction, canReconcileState } = input;
  const reconcileAvailable = canReconcileState !== false;

  // Hard safety rule: uncertain outcomes on lasting or non-safe actions must never auto-retry.
  if (
    UNCERTAIN_OUTCOME_FAILURE_SET.has(failureKind) &&
    (actionSafety === "lasting" || retrySafety !== "safe")
  ) {
    if (retrySafety === "never" || !reconcileAvailable) {
      return {
        strategy: "escalate_to_person",
        allowAutoRetry: false,
        requiresReconciliation: true,
        reason: `Uncertain outcome (${failureKind}) on ${actionSafety}/${retrySafety} action cannot auto-retry and cannot safely reconcile automatically.`
      };
    }
    return {
      strategy: "reconcile_state",
      allowAutoRetry: false,
      requiresReconciliation: true,
      reason: `Uncertain outcome (${failureKind}) on ${actionSafety}/${retrySafety} action requires read-only state reconciliation before any further action.`
    };
  }

  switch (failureKind) {
    case "permission_denied":
      return {
        strategy: "escalate_to_person",
        allowAutoRetry: false,
        requiresReconciliation: false,
        reason: "Permission failure requires person intervention."
      };

    case "invalid_input":
      return {
        strategy: "escalate_to_person",
        allowAutoRetry: false,
        requiresReconciliation: false,
        reason: "Invalid input cannot be resolved by repeating the same call."
      };

    case "missing_prerequisite":
      return {
        strategy: "resolve_prerequisite",
        allowAutoRetry: false,
        requiresReconciliation: false,
        reason: "A required prerequisite must be satisfied before attempting this action again."
      };

    case "stale_target":
      return {
        strategy: "refresh_and_recheck",
        allowAutoRetry: false,
        requiresReconciliation: true,
        reason: "Target reference is stale; re-observe environment state and re-evaluate."
      };

    case "duplicate_result":
      return {
        strategy: "reconcile_state",
        allowAutoRetry: false,
        requiresReconciliation: true,
        reason: "Duplicate result indicates prior execution may already have taken effect; reconcile state."
      };

    case "conflict":
      if (retrySafety === "never") {
        return {
          strategy: "escalate_to_person",
          allowAutoRetry: false,
          requiresReconciliation: true,
          reason: "Conflict on non-retryable action requires person review."
        };
      }
      if (hasCompensatingAction === true && actionSafety === "reversible") {
        return {
          strategy: "compensate_prior",
          allowAutoRetry: false,
          requiresReconciliation: true,
          reason: "Conflict on reversible action with compensating inverse should undo prior state first."
        };
      }
      return {
        strategy: "reconcile_state",
        allowAutoRetry: false,
        requiresReconciliation: true,
        reason: "Conflict requires reconciling current environment state before proceeding."
      };

    case "rate_limited":
    case "unavailable":
      if (retrySafety === "never") {
        return {
          strategy: "escalate_to_person",
          allowAutoRetry: false,
          requiresReconciliation: false,
          reason: `Transient failure (${failureKind}) on action marked retrySafety=never escalates to person.`
        };
      }
      if (retrySafety === "reconcile_first") {
        return reconcileAvailable
          ? {
              strategy: "reconcile_state",
              allowAutoRetry: false,
              requiresReconciliation: true,
              reason: `Failure (${failureKind}) on reconcile_first action must inspect state before retrying.`
            }
          : {
              strategy: "escalate_to_person",
              allowAutoRetry: false,
              requiresReconciliation: true,
              reason: `Failure (${failureKind}) on reconcile_first action cannot reconcile automatically.`
            };
      }
      if (actionSafety === "lasting") {
        return {
          strategy: "wait_for_condition",
          allowAutoRetry: false,
          requiresReconciliation: true,
          reason: `Lasting action hit ${failureKind}; wait for readiness condition before re-evaluating.`
        };
      }
      return {
        strategy: "backoff_and_retry",
        allowAutoRetry: true,
        requiresReconciliation: false,
        reason: `Safe ${actionSafety} action hit ${failureKind}; apply backoff and retry.`
      };

    case "timeout":
      // Reached only when actionSafety !== "lasting" && retrySafety === "safe".
      return {
        strategy: "backoff_and_retry",
        allowAutoRetry: true,
        requiresReconciliation: false,
        reason: `Safe ${actionSafety} action timed out; apply backoff and retry.`
      };

    case "partial_completion":
      // Reached only when actionSafety !== "lasting" && retrySafety === "safe".
      if (actionSafety === "reversible" && hasCompensatingAction === true) {
        return {
          strategy: "compensate_prior",
          allowAutoRetry: false,
          requiresReconciliation: true,
          reason: "Partial completion on reversible action with compensating action should compensate prior work."
        };
      }
      if (actionSafety === "read_only") {
        return {
          strategy: "retry_direct",
          allowAutoRetry: true,
          requiresReconciliation: false,
          reason: "Safe read-only action partially completed and may be retried directly."
        };
      }
      return {
        strategy: "reconcile_state",
        allowAutoRetry: false,
        requiresReconciliation: true,
        reason: "Partial completion on reversible action requires state reconciliation before resuming."
      };

    case "unclassified_fault":
      // Reached only when actionSafety !== "lasting" && retrySafety === "safe".
      if (actionSafety === "read_only") {
        return {
          strategy: "retry_direct",
          allowAutoRetry: true,
          requiresReconciliation: false,
          reason: "Safe read-only action hit an unclassified fault and may be retried directly."
        };
      }
      return {
        strategy: "refresh_and_recheck",
        allowAutoRetry: false,
        requiresReconciliation: true,
        reason: "Safe reversible action hit an unclassified fault; refresh state and recheck."
      };
  }
}
