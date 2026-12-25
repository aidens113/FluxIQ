import { describe, expect, it } from "vitest";
import { ACTION_SAFETY_LEVELS } from "../../rules/index.ts";
import {
  FAILURE_KINDS,
  RECOVERY_STRATEGIES,
  RETRY_SAFETY_LEVELS,
  UNCERTAIN_OUTCOME_FAILURES,
  failureKindSchema,
  recoveryPolicyDecisionSchema,
  recoveryStrategySchema,
  resolveRecoveryPolicy,
  retrySafetySchema
} from "../index.ts";

describe("recovery contracts", () => {
  it("accepts all canonical failure kinds, retry safety levels, and recovery strategies", () => {
    expect(FAILURE_KINDS).toHaveLength(11);
    for (const kind of FAILURE_KINDS) {
      expect(failureKindSchema.parse(kind)).toBe(kind);
    }
    expect(failureKindSchema.safeParse("network_glitch").success).toBe(false);

    for (const level of RETRY_SAFETY_LEVELS) {
      expect(retrySafetySchema.parse(level)).toBe(level);
    }
    expect(retrySafetySchema.safeParse("always").success).toBe(false);

    expect(RECOVERY_STRATEGIES).toHaveLength(8);
    for (const strategy of RECOVERY_STRATEGIES) {
      expect(recoveryStrategySchema.parse(strategy)).toBe(strategy);
    }
    expect(recoveryStrategySchema.safeParse("ignore_and_continue").success).toBe(false);
  });

  it("enforces the hard safety rule: never auto-retry lasting or non-safe actions on uncertain outcomes", () => {
    for (const failureKind of UNCERTAIN_OUTCOME_FAILURES) {
      for (const actionSafety of ACTION_SAFETY_LEVELS) {
        for (const retrySafety of RETRY_SAFETY_LEVELS) {
          if (actionSafety !== "lasting" && retrySafety === "safe") {
            continue;
          }

          for (const canReconcileState of [true, false, undefined] as const) {
            const decision = resolveRecoveryPolicy({
              failureKind,
              actionSafety,
              retrySafety,
              canReconcileState
            });
            expect(() => recoveryPolicyDecisionSchema.parse(decision)).not.toThrow();
            expect(decision.allowAutoRetry).toBe(false);
            expect(decision.requiresReconciliation).toBe(true);
            expect(["reconcile_state", "escalate_to_person"]).toContain(decision.strategy);
            if (retrySafety === "never" || canReconcileState === false) {
              expect(decision.strategy).toBe("escalate_to_person");
            } else {
              expect(decision.strategy).toBe("reconcile_state");
            }
          }
        }
      }
    }
  });

  it("routes safe non-lasting actions and deterministic failure kinds to appropriate strategies", () => {
    expect(
      resolveRecoveryPolicy({
        failureKind: "timeout",
        actionSafety: "read_only",
        retrySafety: "safe"
      })
    ).toMatchObject({ strategy: "backoff_and_retry", allowAutoRetry: true });

    expect(
      resolveRecoveryPolicy({
        failureKind: "unclassified_fault",
        actionSafety: "read_only",
        retrySafety: "safe"
      })
    ).toMatchObject({ strategy: "retry_direct", allowAutoRetry: true });

    expect(
      resolveRecoveryPolicy({
        failureKind: "stale_target",
        actionSafety: "reversible",
        retrySafety: "safe"
      })
    ).toMatchObject({ strategy: "refresh_and_recheck", allowAutoRetry: false });

    expect(
      resolveRecoveryPolicy({
        failureKind: "missing_prerequisite",
        actionSafety: "reversible",
        retrySafety: "safe"
      })
    ).toMatchObject({ strategy: "resolve_prerequisite", allowAutoRetry: false });

    expect(
      resolveRecoveryPolicy({
        failureKind: "conflict",
        actionSafety: "reversible",
        retrySafety: "safe",
        hasCompensatingAction: true
      })
    ).toMatchObject({ strategy: "compensate_prior", allowAutoRetry: false });

    expect(
      resolveRecoveryPolicy({
        failureKind: "rate_limited",
        actionSafety: "lasting",
        retrySafety: "safe"
      })
    ).toMatchObject({ strategy: "wait_for_condition", allowAutoRetry: false });

    expect(
      resolveRecoveryPolicy({
        failureKind: "permission_denied",
        actionSafety: "read_only",
        retrySafety: "safe"
      })
    ).toMatchObject({ strategy: "escalate_to_person", allowAutoRetry: false });

    expect(
      resolveRecoveryPolicy({
        failureKind: "duplicate_result",
        actionSafety: "reversible",
        retrySafety: "safe"
      })
    ).toMatchObject({ strategy: "reconcile_state", allowAutoRetry: false });
  });
});
