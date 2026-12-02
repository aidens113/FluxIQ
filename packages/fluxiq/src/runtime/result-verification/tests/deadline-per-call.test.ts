// The time a verification runs under (t473, live run `run-mv5q4j5c-49bfb5e2`: a judge cut off at 19,985 ms was never
// asked again), so every ask it makes fits the per-call timeout. No model is called.
import { describe, expect, it } from "vitest";
import { automationStudioResultVerificationDeadlineMs, AUTOMATION_STUDIO_RESULT_VERIFICATION_DEADLINE_MS } from "../deadline.ts";

describe("the deadline a verification runs under", () => {
  it("fits every ask at the per-call timeout, and is the default without one", () => {
    expect(automationStudioResultVerificationDeadlineMs(undefined)).toBe(AUTOMATION_STUDIO_RESULT_VERIFICATION_DEADLINE_MS);
    expect(automationStudioResultVerificationDeadlineMs(20_000)).toBe(AUTOMATION_STUDIO_RESULT_VERIFICATION_DEADLINE_MS);
    // A build's 45 s calls: two checks, each asked twice, and the reads around them.
    expect(automationStudioResultVerificationDeadlineMs(45_000)).toBe(4 * 45_000 + 30_000);
  });
});
