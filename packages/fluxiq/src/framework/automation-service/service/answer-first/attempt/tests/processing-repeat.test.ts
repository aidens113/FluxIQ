// @fluxiq-test-group real-sql
// Oscillating completion `processing` declarations (e.g. `{ process: null }` rejected with `result_processing.invalid`)
// and judge refusals over identical evidence climb `completionRefusedAgain` instead of spinning indefinitely (`../attempt/round.ts`).
import { afterEach, describe, expect, it } from "vitest";
import { judgedYes, READ_LOANS, runNode, scriptedAttempt } from "../../tests/fake-library.ts";
import { LOANS_OUTPUT } from "../../tests/fake-library-engine.ts";
import { judgedNo } from "../../tests/endings/support.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

describe("completion processing refusal oscillation", () => {
  it("climbs completionRefusedAgain instead of bypassing repeat detection when invalid processing toggles with judged no", async () => {
    const out = await scriptedAttempt({
      taskProcessing: { process: { columns: ["title"] } },
      script: [
        runNode("read.1", READ_LOANS, { recordOutput: LOANS_OUTPUT }, [], { add: true }),
        { kind: "complete", result: { summary: "First completion.", answer: "V1" } },
        { kind: "complete", result: { summary: "Switch to action-only." }, processing: { process: null } },
        { kind: "complete", result: { summary: "Reworded completion.", answer: "V2" } },
        { kind: "complete", result: { summary: "Switch again." }, processing: { process: null } },
        { kind: "complete", result: { summary: "Fresh round read and complete." } }
      ],
      judge: [
        judgedNo("Still missing what was asked."),
        judgedYes
      ]
    }, cleanups);

    if (out.answered.status !== "answered") throw new Error("Expected answered result.");
    expect(out.answered.attempt.loopsCaught?.near_repeat?.changeApproach ?? 0).toBeGreaterThanOrEqual(1);
    expect(out.requests.filter((r) => r.taskKind === "loop_verification")).toHaveLength(2);
    expect(out.answered.attempt.spend.calls).toBeLessThanOrEqual(8);
  });
});
