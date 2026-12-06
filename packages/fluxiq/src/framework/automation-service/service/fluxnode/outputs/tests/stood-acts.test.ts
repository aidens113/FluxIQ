// The acts a FluxNode's outputs list (`../shaped-outputs.ts`, t1142): every act that stood, landed or may have, each with
// its state, and none that was undone or never done. A lending library's fine, which is none of the Lab's scenarios.
import type { AutomationStudioAttemptAct } from "@fluxiq/contracts/automation";
import { describe, expect, it } from "vitest";
import { fluxNodeShapedOutputs } from "../index.ts";

const act = (id: string, state: AutomationStudioAttemptAct["state"]): AutomationStudioAttemptAct => ({ id, what: `Fine ${id}`, where: "The library desk", classes: ["move_money"], state });
const shaped = (acts: AutomationStudioAttemptAct[]) => fluxNodeShapedOutputs(undefined, { runId: "run", flowId: "flow", inputs: {}, acts });

describe("the acts a FluxNode's outputs list", () => {
  it("is an act whose answer never came, said as one that may have landed, where it is the task's one act", () => {
    expect(shaped([act("f1", "may_have_landed")]).outputs).toEqual({ acts: [{ what: "Fine f1", where: "The library desk", classes: ["move_money"], state: "may_have_landed" }] });
  });

  it("is every act that stood, in order, and none undone or never done", () => {
    const outputs = shaped([act("f1", "landed"), act("f2", "undone"), act("f3", "may_have_landed"), act("f4", "not_done")]).outputs as { acts: { what: string; state: string }[] };
    expect(outputs.acts.map((each) => [each.what, each.state])).toEqual([["Fine f1", "landed"], ["Fine f3", "may_have_landed"]]);
  });

  it("is nothing where no act stood and nothing was read", () => {
    expect(shaped([act("f2", "undone")]).outputs).toBeUndefined();
  });

  it("emits prose answerText as string output when proseAnswer is true even alongside an incidental 1-row scalar read (Wave 6 MDN)", () => {
    const out = fluxNodeShapedOutputs(undefined, {
      runId: "run",
      flowId: "flow",
      inputs: {},
      acts: [],
      rows: { datasetId: "d1", columns: [{ id: "value", label: "value" }], rows: [{ value: "reduce(callbackFn, initialValue)" }] },
      answerText: "Syntax: Array.prototype.reduce(callbackFn, initialValue). Returns the accumulated result.",
      proseAnswer: true
    });
    expect(out.outputs).toBe("Syntax: Array.prototype.reduce(callbackFn, initialValue). Returns the accumulated result.");
  });
});
