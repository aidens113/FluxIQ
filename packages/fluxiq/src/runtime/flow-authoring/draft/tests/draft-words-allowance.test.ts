// A draft line's words and a read's kept values are whole while they fit the model-view allowance.
import { describe, expect, it } from "vitest";
import { automationStudioFlowDraftStepWordsOf } from "../step-words.ts";

const call = { toolId: "core.run_node", value: { node: "web.output.dom-click", parameters: {} } };

describe("the words a draft line carries", () => {
  it("are whole past the old 160 characters", () => {
    const text = "Add to basket ".repeat(60).trim();
    expect(automationStudioFlowDraftStepWordsOf(() => ({ target: text }), call)).toEqual({ target: text });
  });

  it("past the allowance keep the leading part and say how much was left out, as an estimate", () => {
    const huge = "word ".repeat(40_000).trim();
    const said = automationStudioFlowDraftStepWordsOf(() => ({ target: huge }), call)!.target!;
    expect(said.length).toBeLessThan(huge.length);
    expect(said).toMatch(/an estimated \d+ more tokens of this text are left out/u);
  });
});
