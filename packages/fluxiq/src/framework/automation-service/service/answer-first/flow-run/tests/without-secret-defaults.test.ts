// A saved Flow keeps no default for a secret input, and no fixed value becomes a binding by equality (t1144).
import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../../../../core/index.ts";
import type { AutomationStudioFlowDraftStep } from "../../../../../../runtime/flow-authoring/draft/index.ts";
import { runWithAutomationStudioRunSecrets } from "../../../../../../runtime/run-secrets/index.ts";
import { automationStudioAnswerFirstWithoutSecretDefaults as settled } from "../index.ts";

const step = (parameters: JsonObject, position = 1): AutomationStudioFlowDraftStep => {
  const value = { node: "domain.library.find_loans", parameters, consequences: [] };
  return { position, id: `s.${position}`, iteration: position, callId: `c.${position}`, toolId: "core.run_node", actionId: "domain.library.find_loans", input: value, ranWith: structuredClone(value), effect: "observe", effectApplied: true, proposes: true, disposition: "kept" };
};
const input = (name: string, fallback?: JsonValue): JsonObject => ({ $state: { path: name, ...(fallback === undefined ? {} : { fallback }) } });

describe("what a saved Flow keeps of its steps' values", () => {
  it("keeps a number equal to a secret's value by chance as the fixed value it is (WD-3)", () => {
    // The stage's y was read off the target; the person's value is the same number. Only the model's own binding says which it was.
    const steps = [step({ x: 27, y: 45, where: { words: ["45"] } }, 1), step({ volume: input("volume", 45) }, 2)];
    const out = runWithAutomationStudioRunSecrets({ code: "45" }, () => settled(steps));
    expect(out[0]).toBe(steps[0]);
    expect(out[1]).toBe(steps[1]);
  });

  it("never rewrites a node parameter's saved identity record, whatever it shows (WD-1)", () => {
    // The record Core wrote to find the target again: what it shows is the target's own, never a binding.
    const record = { attributes: { kind: "choice", name: "Mode", value: "heat", choices: ["heat", "cool", "off"] } };
    const steps = [step({ target: record, mode: input("mode", "cool") })];
    const [one] = runWithAutomationStudioRunSecrets({ pin: "heat" }, () => settled(steps));
    expect(one).toBe(steps[0]);
  });

  it("drops the default a secret binding holds, by its name or its value, in what it was written and ran with", () => {
    const steps = [step({ password: input("password", "[withheld]"), echoed: input("pin", "hunter2"), title: input("title", "Atlas"), typed: "hunter2" })];
    const [one] = runWithAutomationStudioRunSecrets({ password: "hunter2" }, () => settled(steps));
    expect(one!.input.parameters).toEqual({ password: input("password"), echoed: input("pin"), title: input("title", "Atlas"), typed: "hunter2" });
    expect(one!.ranWith?.parameters).toEqual(one!.input.parameters);
  });

  it("changes nothing without a run's secrets: a secret's name is then an ordinary input", () => {
    const steps = [step({ password: input("password", "x"), title: "Atlas" })];
    expect(settled(steps)[0]).toBe(steps[0]);
  });
});
