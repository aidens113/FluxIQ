// A refused candidate names the steps the model wrote (t378), on the scripts
// two live builds actually sent (`./live-submissions-fixture.ts`).
//
// Lane B (`run-mv0fu9pb-57454dc4`, 0058) was refused at "nodes 10 and 17" --
// the steps at lines 32 and 58 -- guessed two other steps, resent its script
// unchanged and the repeat guard ended the build. Lane C (`run-mv0fuotv-805294d7`,
// 0036) wrote its loop's bound under the span's last step and was refused for a
// repeat inside a repeat.
import { describe, expect, it } from "vitest";
import { acceptAutomationStudioFlowBootstrapResult } from "../../authoring/index.ts";
import { LANE_C_SUBMITTED_FLOW } from "./live-submissions-fixture.ts";
import { REFUSAL_TEST_RESOLUTION, refusalTestRegistry } from "./refusal-domain-fixture.ts";

describe("lane C's submission", () => {
  it("passes assembly and routing: its repeat most bounds the span it is written in", () => {
    const accepted = acceptAutomationStudioFlowBootstrapResult({ result: { flow: LANE_C_SUBMITTED_FLOW }, registry: refusalTestRegistry(), resolution: REFUSAL_TEST_RESOLUTION });
    if (!accepted.ok) throw new Error(JSON.stringify(accepted.issues));
    expect(accepted.issues.filter((issue) => issue.severity === "error")).toEqual([]);
    const nodes = accepted.plan.subflows[0]!.nodes;
    const pass = nodes.find((node) => node.definitionId === "builtin.control.repeat");
    expect(pass?.parameters?.most).toBe(10);
    // The loop's derived nodes are placed at the step that says repeat (line 10).
    expect(accepted.locator?.nodes[`0.${nodes.indexOf(pass!)}`]).toEqual({ step: "read this page of results", label: "page", line: 10 });
  });
});
