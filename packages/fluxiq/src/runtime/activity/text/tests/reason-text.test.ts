// t1134 (G12): a model's reason names environment node ids as their view lines print them (`[nq3vx]`), and
// the person is never shown one. The web's `tN` handles are screened beside them until the phase 2 cutover.
import { describe, expect, it } from "vitest";
import { automationStudioActivityReasonText } from "../index.ts";

describe("an environment node id in a model's reason", () => {
  it("leaves out an id in its brackets, quoted or not, and an aside of ids", () => {
    expect(automationStudioActivityReasonText("Pressing [nq3vx] to pay.")).toBe("Pressing to pay.");
    expect(automationStudioActivityReasonText("Pressing `[nq3vx]`, the Pay button.")).toBe("Pressing, the Pay button.");
    expect(automationStudioActivityReasonText("Pressing the Pay button ([nq3vx], nk7ab2).")).toBe("Pressing the Pay button.");
  });

  it("leaves out a bare id that holds a digit, and keeps a word of letters alone", () => {
    expect(automationStudioActivityReasonText("Pressing nq3vx to pay.")).toBe("Pressing to pay.");
    expect(automationStudioActivityReasonText("Nothing new; never mind the notes.")).toBe("Nothing new; never mind the notes.");
    expect(automationStudioActivityReasonText("nothing to do here")).toBe("nothing to do here");
  });

  it("still leaves out a web handle until the cutover", () => {
    expect(automationStudioActivityReasonText("Pressing t12 to pay.")).toBe("Pressing to pay.");
  });
});
