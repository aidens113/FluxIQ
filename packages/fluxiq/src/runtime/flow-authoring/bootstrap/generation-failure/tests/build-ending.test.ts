// The two endings of a build that could not finish (t208): each carries a
// message the person reads, and reads back through the one parse its producer
// shares -- beside its own code and never beside any other.
import { describe, expect, it } from "vitest";
import { flowBootstrapPhaseFailure, parseAutomationStudioFlowBootstrapBuildEnding, parseAutomationStudioFlowBootstrapFailureDiagnostic } from "../index.ts";
const ACCOUNTING = { requestId: "evidence.ending", estimatedInputTokens: 9_000, inputTokens: 9_000, outputTokens: 900, totalTokens: 9_900, estimatedCostUsd: 0.1 };

describe("the ending of a build that could not finish", () => {
  it("reads back every round's stop, past the 8,192 bytes of them it once kept", () => {
    const stops = Array.from({ length: 1_000 }, (_, round) => ({ round, stopped: "repeat_without_progress" as const }));
    const ending = { kind: "not_finished", message: "It stopped.", notDone: [], tried: { rounds: 1_000, decisions: 9_000, stepsInFlow: 3, tested: "not_tested", stops } };
    expect(parseAutomationStudioFlowBootstrapBuildEnding(ending, "flow_bootstrap.build_not_finished")).toEqual(ending);
    expect(parseAutomationStudioFlowBootstrapBuildEnding({ ...ending, tried: { ...ending.tried, stops: [...stops, { round: 1, stopped: "other" }] } }, "flow_bootstrap.build_not_finished")).toBeNull();
  });

  it("t1131 finding 16: reads back every act the build left not done, however many an instruction named", () => {
    const notDone = Array.from({ length: 40 }, (_, index) => ({ id: `a${index + 1}`, quote: `do thing ${index}`, todo: "not_tried" }));
    const ending = { kind: "not_finished", message: "It stopped.", notDone, tried: { rounds: 1, decisions: 2, stepsInFlow: 3, tested: "not_tested", stops: [] } };
    expect(parseAutomationStudioFlowBootstrapBuildEnding(ending, "flow_bootstrap.build_not_finished")).toEqual(ending);
  });

  it("cannot be written by a phase failure, which has no message to give", () => {
    for (const code of ["flow_bootstrap.not_doable", "flow_bootstrap.evidence_budget_exhausted"] as const) {
      const { diagnostic } = flowBootstrapPhaseFailure("provider_output_validation", ACCOUNTING, code);
      expect(diagnostic.code).toBe("flow_bootstrap.provider_output_validation_failed");
      expect(parseAutomationStudioFlowBootstrapFailureDiagnostic(diagnostic)).toEqual(diagnostic);
    }
  });
});
