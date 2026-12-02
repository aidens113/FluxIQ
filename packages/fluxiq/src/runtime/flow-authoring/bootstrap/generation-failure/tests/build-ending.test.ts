// The two endings of a build that could not finish (t208): each carries a
// message the person reads, and reads back through the one parse its producer
// shares -- beside its own code and never beside any other.
import { describe, expect, it } from "vitest";
import { flowBootstrapPhaseFailure, parseAutomationStudioFlowBootstrapFailureDiagnostic } from "../index.ts";
const ACCOUNTING = { requestId: "evidence.ending", estimatedInputTokens: 9_000, inputTokens: 9_000, outputTokens: 900, totalTokens: 9_900, estimatedCostUsd: 0.1 };

describe("the ending of a build that could not finish", () => {

  it("cannot be written by a phase failure, which has no message to give", () => {
    for (const code of ["flow_bootstrap.not_doable", "flow_bootstrap.evidence_budget_exhausted"] as const) {
      const { diagnostic } = flowBootstrapPhaseFailure("provider_output_validation", ACCOUNTING, code);
      expect(diagnostic.code).toBe("flow_bootstrap.provider_output_validation_failed");
      expect(parseAutomationStudioFlowBootstrapFailureDiagnostic(diagnostic)).toEqual(diagnostic);
    }
  });
});
