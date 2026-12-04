import { describe, expect, it } from "vitest";
import { automationStudioFlowBootstrapCandidateKept, parseAutomationStudioFlowBootstrapCandidateKept } from "../index.ts";

// A failed candidate build names every trial it ran, where it once named the first sixteen and only counted the rest (t1131).
describe("the candidate a failed build kept", () => {
  it("names every trial, past the sixteen it once named, and reads back whole", () => {
    const trials = Array.from({ length: 20 }, (_, index) => ({ revision: index + 1, verdict: index === 19 ? "yes" : "no", trialRunId: `run.trial.${index}`, ...(index === 19 ? {} : { code: "trial.judged_no" }) }));
    const kept = automationStudioFlowBootstrapCandidateKept({ candidateId: "candidate.one", draft: "saved", latest: { revision: 20, digest: "digest.twenty" }, trials });
    expect(kept.trialCount).toBe(20);
    expect(kept.trials).toHaveLength(20);
    expect(kept.trials[19]).toEqual({ revision: 20, verdict: "yes", trialRunId: "run.trial.19" });
    expect(parseAutomationStudioFlowBootstrapCandidateKept(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
  });
});
