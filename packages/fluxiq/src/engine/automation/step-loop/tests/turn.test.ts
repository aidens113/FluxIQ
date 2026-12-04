// A run gives the process a turn every so many steps (t1131 N1), so a run whose
// steps are all the engine's own, a loop left behind and a cycle after it
// included, never holds a timer, a deadline or another run from its first step
// to its last.
import { describe, expect, it } from "vitest";
import type { AutomationStudioFlowDocument } from "../../tests/fixture-contracts.ts";
import type { AutomationStudioFlowNode } from "../../../../flows/executable/graph/index.ts";
import { AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS } from "../../progress/index.ts";
import { runAutomationStudioGraph, type AutomationStudioGraphExecutionOptions } from "../../index.ts";
import { AUTOMATION_STUDIO_STEPS_BETWEEN_TURNS, automationStudioTurnBetweenSteps } from "../index.ts";

const edge = (sourceNodeId: string, sourcePortId: string, targetNodeId: string, targetPortId = "in") => ({ id: `${sourceNodeId}.${sourcePortId}.${targetNodeId}.${targetPortId}`, sourceNodeId, sourcePortId, targetNodeId, targetPortId });
const hostStep = (id: string): AutomationStudioFlowNode => ({ id, definitionId: "test.step" });
const START: AutomationStudioFlowNode = { id: "start", definitionId: "builtin.control.start" };
const flowOf = (nodes: AutomationStudioFlowNode[], edges: AutomationStudioFlowDocument["edges"]): AutomationStudioFlowDocument => ({ schemaVersion: "0.1", flowId: "flow.turns", ownerKind: "routine", ownerId: "routine.test", name: "Turns", createdAt: 1, updatedAt: 1, nodes, edges });

/** A host whose every step settles without leaving the thread, and how many it has run. */
function host(): { options: Partial<AutomationStudioGraphExecutionOptions>; steps: () => number } {
  let steps = 0;
  const options: Partial<AutomationStudioGraphExecutionOptions> = {
    delay: async () => undefined,
    nativeNodeExecutor: async ({ node: { definitionId } }) => {
      if (definitionId !== "test.step") return undefined;
      steps += 1;
      return { result: { status: "success", route: "success", outputs: { ok: true } } };
    }
  };
  return { options, steps: () => steps };
}

/** Counts the turns the process takes until `stop` is called: each turn asks for the next. */
function turnsOfTheProcess(): { taken: () => number; stop: () => void } {
  let taken = 0;
  let going = true;
  const next = (): void => {
    if (!going) return;
    taken += 1;
    setImmediate(next);
  };
  setImmediate(next);
  const stop = (): void => {
    going = false;
  };
  return { taken: () => taken, stop };
}

describe("t1131 N1: the turn a run gives the process between steps", () => {
  it("is one real turn of the process, every so many steps and at no other", async () => {
    const order: string[] = [];
    for (let step = 0; step < AUTOMATION_STUDIO_STEPS_BETWEEN_TURNS - 1; step += 1) expect(automationStudioTurnBetweenSteps(step)).toBeUndefined();
    setImmediate(() => order.push("the process"));
    const turn = automationStudioTurnBetweenSteps(AUTOMATION_STUDIO_STEPS_BETWEEN_TURNS - 1);
    expect(turn).toBeInstanceOf(Promise);
    await Promise.resolve();
    order.push("still this turn");
    await turn;
    order.push("the run again");
    expect(order).toEqual(["still this turn", "the process", "the run again"]);
    expect(automationStudioTurnBetweenSteps(2 * AUTOMATION_STUDIO_STEPS_BETWEEN_TURNS - 1)).toBeInstanceOf(Promise);
    expect(automationStudioTurnBetweenSteps(2 * AUTOMATION_STUDIO_STEPS_BETWEEN_TURNS)).toBeUndefined();
  });

  it("lets a timer fire while a run goes round a cycle after its loop, with no command run and a host that never waits", async () => {
    // A Repeat of one pass, then c and d round and round: the run ends when it has made no progress for long enough.
    const flow = flowOf([START, { id: "again", definitionId: "builtin.control.repeat", parameterValues: { most: 1, maxStepsPerIteration: 5_000 } }, hostStep("a"), hostStep("c"), hostStep("d")], [edge("start", "success", "again"), edge("again", "body", "a"), edge("a", "success", "again"), edge("again", "done", "c"), edge("c", "success", "d"), edge("d", "success", "c")]);
    const { options, steps } = host();
    const process = turnsOfTheProcess();
    let firedAtStep: number | undefined;
    const timer = setTimeout(() => {
      firedAtStep = steps();
    }, 0);
    const trace = await runAutomationStudioGraph(flow, options);
    process.stop();
    clearTimeout(timer);
    expect(trace.status).toBe("failed");
    expect(trace.attempts).toHaveLength(6 + AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS);
    // The run took its turns: one for every so many of its steps, each of them a turn the process had.
    expect(process.taken()).toBeGreaterThanOrEqual(Math.floor(trace.attempts.length / AUTOMATION_STUDIO_STEPS_BETWEEN_TURNS));
    // And the timer fired while the run was still going round, not after it.
    expect(firedAtStep).toBeDefined();
    expect(firedAtStep!).toBeLessThan(steps());
  }, 120_000);
});
