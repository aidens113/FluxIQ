// Where a carried-on attempt's saved Flow had got to (`../left-at.ts`), so a step done by hand from there stands in for the
// one it left rather than following it. A lending library's steps, which are none of the Lab's realistic scenarios.
import { describe, expect, it } from "vitest";
import type { AutomationStudioFlowDraftStep } from "../../../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioAnswerFirstStandIn } from "../../flow-run/index.ts";
import type { AutomationStudioAnswerFirstStepOrigin } from "../../task-memory/index.ts";
import { automationStudioAnswerFirstLeftAt } from "../index.ts";

const NODES = ["library.open_account", "library.pay_fine", "library.close_account"];

const step = (position: number, id: string, actionId: string): AutomationStudioFlowDraftStep => ({ position, id, iteration: position, actionId, toolId: "core.run_node", input: { node: actionId, parameters: {} }, effect: "mutate", disposition: "kept", proposes: true });
const saved = () => NODES.map((node, index) => step(index + 1, `d${index + 1}`, node));
const origins = (...ran: AutomationStudioAnswerFirstStepOrigin["ran"][]): AutomationStudioAnswerFirstStepOrigin[] => ran.map((each, index) => ({ position: index + 1, from: "saved", ...(each ? { ran: each } : {}) }));

describe("where a carried-on attempt's saved Flow was left", () => {
  it("is the first step after one that ran that did not run itself", () => {
    expect(automationStudioAnswerFirstLeftAt({ path: "run_flow", origins: origins("passed", "skipped", undefined) }, saved())?.outcome).toMatchObject({ kind: "ran", reachedEnd: false, failing: { position: 3 } });
    expect(automationStudioAnswerFirstLeftAt({ path: "run_flow_then_explore", origins: origins("passed", "failed", "not_reached") }, saved())?.outcome).toMatchObject({ failing: { position: 2 } });
  });

  it("is nowhere where no Flow ran, its record says none of its steps did, all did, or nothing is carried on", () => {
    expect(automationStudioAnswerFirstLeftAt(undefined, saved())).toBeUndefined();
    expect(automationStudioAnswerFirstLeftAt({ path: "explore", origins: origins("passed", undefined, undefined) }, saved())).toBeUndefined();
    expect(automationStudioAnswerFirstLeftAt({ path: "run_flow", origins: origins("failed", "not_reached", "not_reached") }, saved())).toBeUndefined();
    expect(automationStudioAnswerFirstLeftAt({ path: "run_flow", origins: origins("passed", "passed", "passed") }, saved())).toBeUndefined();
  });

  it("is its first step, how far it got not known, where it was cut off before its ending said how far any step got", () => {
    expect(automationStudioAnswerFirstLeftAt({ path: "run_flow", origins: origins(undefined, undefined, undefined) }, saved())).toMatchObject({ progressUnknown: true, outcome: { kind: "ran", reachedEnd: false, failing: { position: 1 } } });
  });

  it("is its first step, how far it got not known, where the task remembers none of its steps, as of one cut off before it ever ended", () => {
    expect(automationStudioAnswerFirstLeftAt({ path: "run_flow", origins: [] }, saved())).toMatchObject({ progressUnknown: true, outcome: { kind: "ran", reachedEnd: false, failing: { position: 1 } } });
    // Cut off after the account was opened, with nothing remembered: the fine paid and the account closed again by hand.
    const steps = [...saved(), step(4, "d4", "library.pay_fine"), step(5, "d5", "library.close_account")];
    const run = { flowRun: automationStudioAnswerFirstLeftAt({ path: "run_flow", origins: [] }, saved()), startedWith: saved(), steps, forwardPassed: new Set<string>() };
    expect(automationStudioAnswerFirstStandIn(run)).toBe(true);
    expect(run.steps.filter((each) => each.disposition === "kept").map((each) => each.id)).toEqual(["d1", "d4", "d5"]);
  });

  it("is where the end of the Flow done again by hand takes the place of the saved steps it did, where how far it got is not known", () => {
    // Cut off after the account was opened (nothing says so): the fine paid and the account closed again by hand.
    const steps = [...saved(), step(4, "d4", "library.open_account"), step(5, "d5", "library.pay_fine"), step(6, "d6", "library.close_account")].map((each) => (each.id === "d4" ? { ...each, effectApplied: false, proposes: false } : each));
    const run = { flowRun: automationStudioAnswerFirstLeftAt({ path: "run_flow", origins: origins(undefined, undefined, undefined) }, saved()), startedWith: saved(), steps, forwardPassed: new Set<string>() };
    expect(automationStudioAnswerFirstStandIn(run)).toBe(true);
    expect(run.steps.filter((each) => each.disposition === "kept" && each.proposes !== false).map((each) => each.id)).toEqual(["d1", "d5", "d6"]);
    // A second time changes nothing.
    expect(automationStudioAnswerFirstStandIn(run)).toBe(false);
  });

  it("is where the step done by hand takes its place, so the Flow does not keep both", () => {
    const run = { flowRun: automationStudioAnswerFirstLeftAt({ path: "run_flow", origins: origins("passed", "passed", undefined) }, saved()), startedWith: saved(), steps: [...saved(), step(4, "d4", "library.close_account")], forwardPassed: new Set<string>() };
    expect(automationStudioAnswerFirstStandIn(run)).toBe(true);
    expect(run.steps.filter((each) => each.disposition === "kept").map((each) => each.id)).toEqual(["d1", "d2", "d4"]);
  });
});
