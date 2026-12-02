// What the model is told in candidate mode when a call is refused as a repeat
// (`../candidate-feedback.ts`). Lane C (`run-mv0fuotv-805294d7`, C2) resent one
// refused script three times, told each time to amend a draft candidate mode
// does not have and that the Flow so far would then be tested and judged.
import { describe, expect, it } from "vitest";
import { automationStudioLlmEvidenceRepeatGuard } from "../outcomes.ts";
import { automationStudioLlmEvidenceRepeatRefusalNote } from "../feedback.ts";

/** A refusal as `../../../flow-bootstrap/candidate/submission-refusal.ts` gives it, its issues carrying step, line and instead. */
const ISSUES = [
  { code: "authoring.repeat.bound_inside_span", path: "plan.subflows.0.nodes.9", step: 10, line: 27, instead: "Write `repeat most: 10` under `repeat while`." },
  { code: "authoring.repeat.unbounded", path: "plan.subflows.0.nodes.9", step: 10, line: 23 }
];
const REFUSAL = { ok: false, revision: 2, diagnostics: { ok: false, refusal: "flow_bootstrap.completion_refused", issues: ISSUES }, issueCodes: ISSUES.map((issue) => issue.code), next: "Correct every listed issue." };
const SCRIPT = { flow: "flow: Read the list\nstep: open it\n  node: web.browser-navigate\n  url: https://example.test/" };

function storedRefusal() {
  const guard = automationStudioLlmEvidenceRepeatGuard();
  guard.seen("s1");
  guard.recorded({ callId: "submit-2", toolId: "core.submit_candidate", input: SCRIPT, effect: "observe", proposes: true, effectApplied: false, refused: true, resultCode: "flow_bootstrap.completion_refused", answer: JSON.stringify(REFUSAL) });
  return guard.blocks("core.submit_candidate", SCRIPT)!;
}

describe("a repeat refused in candidate mode", () => {

  it("leaves the legacy note as it was outside candidate mode, issues and all", () => {
    const note = automationStudioLlmEvidenceRepeatRefusalNote({ toolId: "core.submit_candidate", earlier: storedRefusal(), inARow: 1 });
    expect(String(note.instruction)).toContain("amend the draft");
    expect(note).not.toHaveProperty("issues");
  });
});
