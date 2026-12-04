// A step's record is read to its end, however many values it holds and however deep (t1131): a choice set, or an object
// named, past the first few hundred values or six levels down is found all the same.
import { describe, expect, it } from "vitest";
import type { AutomationStudioFlowDraftStep } from "../../../draft/index.ts";
import { automationStudioInstructedChoiceSetBy } from "../choice-evidence.ts";
import type { AutomationStudioInstructedAct, AutomationStudioInstructedChoice } from "../contracts.ts";
import { automationStudioInstructedActs } from "../instruction-acts.ts";
import { automationStudioInstructedActStepActsOn } from "../object-binding.ts";
import { automationStudioInstructedStepStrings } from "../step-strings.ts";

const filler = (count: number) => Array.from({ length: count }, (_, index) => `filler ${index}`);
const deep = (value: unknown, levels: number): unknown => (levels === 0 ? value : { in: deep(value, levels - 1) });
const step = (input: unknown, replay: unknown = {}): AutomationStudioFlowDraftStep => ({ position: 1, id: "d1", iteration: 1, actionId: "demo.press", input, effect: "mutate", effectApplied: true, disposition: "kept", replay } as unknown as AutomationStudioFlowDraftStep);

describe("the strings of a step's record", () => {
  it("are every one in order, key names left out, and end for a record that holds itself", () => {
    const loop: Record<string, unknown> = { a: "one", list: ["two", { b: "three" }], n: 4 };
    loop.self = loop;
    expect([...automationStudioInstructedStepStrings(loop, "four")]).toEqual(["one", "two", "three", "four"]);
  });
});

describe("a choice a step's own input sets", () => {
  const choice = (kind: "quantity" | "variant", value: string) => ({ choice: kind, value } as unknown as AutomationStudioInstructedChoice);

  it.each([["past 200 values", [...filler(500), "two"]], ["deeper than six levels", deep("2", 12)]])("is found %s", (_what, value) => {
    expect(automationStudioInstructedChoiceSetBy(step({ parameters: value }), choice("quantity", "two"))).toBe(true);
    expect(automationStudioInstructedChoiceSetBy(step({ parameters: value }), choice("quantity", "three"))).toBe(false);
  });

  it("is found for a variant past 200 values", () => {
    expect(automationStudioInstructedChoiceSetBy(step({ parameters: [...filler(500), "12-double-rolls"] }), choice("variant", "12 Double Rolls"))).toBe(true);
  });
});

describe("the object a step's record names", () => {
  const acts: AutomationStudioInstructedAct[] = automationStudioInstructedActs("Add the Larkfield Garden Twine to my cart, then save the Ashdown Potting Compost to my saved items.");

  it.each([["past 400 values", (words: string) => [...filler(900), words]], ["deeper than six levels", (words: string) => deep(words, 12)]])("is found %s", (_what, place) => {
    const [twine, compost] = acts;
    expect(twine && compost).toBeTruthy();
    expect(automationStudioInstructedActStepActsOn(twine!, acts, step({}, { produced: place("Larkfield Garden Twine, 50m") }), [])).toBeUndefined();
    expect(automationStudioInstructedActStepActsOn(twine!, acts, step({}, { produced: place("Ashdown Potting Compost, 40L") }), [])).toBe(compost);
  });
});
