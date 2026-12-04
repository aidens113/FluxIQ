// A draft line's words and a read's kept values are whole while they fit the model-view allowance.
import { describe, expect, it } from "vitest";
import { MODEL_VIEW_ALLOWANCE_TOKENS, modelViewTokens } from "../../../model-presentation/index.ts";
import { automationStudioFlowDraftEntry } from "../entry.ts";
import type { AutomationStudioFlowDraftStep } from "../step.ts";
import { automationStudioFlowDraftStepWordsOf } from "../step-words.ts";

const call = { toolId: "core.run_node", value: { node: "web.output.dom-click", parameters: {} } };

describe("the words a draft line carries", () => {
  it("are whole past the old 160 characters", () => {
    const text = "Add to basket ".repeat(60).trim();
    expect(automationStudioFlowDraftStepWordsOf(() => ({ target: text }), call)).toEqual({ target: text });
  });

  it("t1131 finding 11: are kept whole in the step, however long (what the model is shown is held by the entry's one allowance)", () => {
    const huge = "word ".repeat(40_000).trim();
    expect(automationStudioFlowDraftStepWordsOf(() => ({ target: huge }), call)!.target).toBe(huge);
  });
});

type Shown = { wordsLeftOutSaid?: string; steps: Array<{ does?: { target?: string; text?: string }; control?: string }> };
const line = (position: number, over: Partial<AutomationStudioFlowDraftStep>): AutomationStudioFlowDraftStep => ({ position, iteration: position, callId: `call.${position}`, actionId: "press", input: {}, effect: "mutate", effectApplied: true, disposition: "kept", ...over });
const shown = (steps: AutomationStudioFlowDraftStep[]): Shown => automationStudioFlowDraftEntry({ steps })!.value as Shown;
const wordsTokens = (entry: Shown): number => modelViewTokens(entry.steps.map((each) => [each.does?.target, each.does?.text, each.control]));

describe("t1131 finding 11: the draft's words draw on one allowance", () => {
  it("many steps with large words never show the model more than the allowance, and say what was left out", () => {
    const steps = Array.from({ length: 60 }, (_, index) => line(index + 1, { words: { target: `target${index} ${"t".repeat(30_000)}`, text: `text${index} ${"x".repeat(30_000)}` } }));
    const entry = shown(steps);
    expect(wordsTokens(entry) + modelViewTokens(entry.wordsLeftOutSaid)).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS + 600);
    expect(entry.steps.at(-1)!.does).toBeUndefined();
    expect(entry.wordsLeftOutSaid).toMatch(/steps did not fit the allowance.*estimated.*left out/u);
    expect(entry.steps[0]!.does!.target!.startsWith("target0 ")).toBe(true);
  });

  it("a single huge control is shortened, never shown whole past the allowance", () => {
    const huge = `Add ${"w".repeat(900_000)}`;
    const entry = shown([line(1, { control: huge })]);
    expect(modelViewTokens(entry.steps[0]!.control)).toBeLessThanOrEqual(MODEL_VIEW_ALLOWANCE_TOKENS);
    expect(entry.steps[0]!.control).toMatch(/left out/u);
  });

  it("below the allowance every step's words are shown whole", () => {
    const steps = Array.from({ length: 20 }, (_, index) => line(index + 1, { words: { target: `target${index} ${"t".repeat(2_000)}`, text: "typed text" } }));
    const entry = shown(steps);
    expect(entry.steps.map((each) => each.does!.target)).toEqual(steps.map((each) => each.words!.target));
  });
});
