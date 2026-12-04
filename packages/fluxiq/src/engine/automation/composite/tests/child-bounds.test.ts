// What a run its bounds overtook is answered with (t1138): the attempts that had ended by then, as its saved trace would
// hold them, and never one still under way. A node that ignores its signal is not waited for, and takes nothing else with it.
import { describe, expect, it } from "vitest";
import { automationNodeStateBinding } from "../../../../components/automation/index.ts";
import type { AutomationStudioFlowDocument } from "../../tests/fixture-contracts.ts";
import { runAutomationStudioGraph, type AutomationStudioGraphExecutionOptions } from "../../index.ts";
import { runAutomationStudioChildWithBounds } from "../index.ts";

const press = (id: string) => ({ id, definitionId: "builtin.policy.action", parameterValues: { outputId: `synthetic.${id}`, parameters: { typed: automationNodeStateBinding("typed") } } });
const flow: AutomationStudioFlowDocument = {
  schemaVersion: "0.1", flowId: "flow.synthetic-bounds", ownerKind: "task", ownerId: "task.synthetic", name: "Bounds", createdAt: 1, updatedAt: 1,
  nodes: [press("first"), press("second"), press("hangs")],
  edges: [
    { id: "first.second", sourceNodeId: "first", sourcePortId: "success", targetNodeId: "second", targetPortId: "in" },
    { id: "second.hangs", sourceNodeId: "second", sourcePortId: "failed", targetNodeId: "hangs", targetPortId: "in" }
  ]
};
const TYPED = "words-a-person-typed";

/** Runs the Flow under its bounds: its first press lands, its second fails and quotes what was typed, and its third never answers. `overtake` is called once it is under way. */
async function overtaken(bounds: { signal?: AbortSignal; deadlineAt?: number; startTimer?: NonNullable<AutomationStudioGraphExecutionOptions["startTimer"]> }, overtake: () => void) {
  const dispatched: string[] = [];
  return {
    trace: await runAutomationStudioChildWithBounds((signal, progress) => runAutomationStudioGraph(flow, {
      signal, progress, inputs: { typed: TYPED }, delay: async () => undefined,
      effectDispatcher: async (effect) => {
        const outputId = String((effect.payload as { outputId?: unknown }).outputId);
        dispatched.push(outputId);
        if (outputId === "synthetic.first") return { status: "success", route: "success", outputs: {} };
        if (outputId === "synthetic.second") return { status: "failed", route: "failed", outputs: {}, message: `Nothing is called ${TYPED} here.`, failure: { category: "action_failed", code: "synthetic.refused", retryable: false, stage: "execution", effect: "unacted" } };
        overtake();
        return await new Promise<never>(() => undefined);
      }
    }), bounds.deadlineAt, bounds.signal, undefined, undefined, bounds.startTimer),
    dispatched
  };
}

describe("a run its bounds overtook", () => {
  it("that a person stopped keeps every attempt that ended, the failed one with its failure, and withholds what its saved trace would", async () => {
    const stop = new AbortController();
    const { trace, dispatched } = await overtaken({ signal: stop.signal }, () => stop.abort(new Error("Stopped.")));
    expect(dispatched).toEqual(["synthetic.first", "synthetic.second", "synthetic.hangs"]);
    expect(trace).toMatchObject({ status: "cancelled", message: "Run cancelled.", values: {}, effects: [] });
    expect(trace.attempts.map((attempt) => [attempt.nodeId, attempt.status, attempt.failure?.code])).toEqual([["first", "succeeded", undefined], ["second", "failed", "synthetic.refused"]]);
    expect(JSON.stringify(trace)).not.toContain(TYPED);
  });

  it("at its deadline keeps them too", async () => {
    let fire!: () => void;
    const startTimer: NonNullable<AutomationStudioGraphExecutionOptions["startTimer"]> = (_wait, _delayMs, passed) => {
      fire = passed;
      return { cancel: () => undefined };
    };
    const { trace } = await overtaken({ deadlineAt: Date.now() + 60_000, startTimer }, () => fire());
    expect(trace).toMatchObject({ status: "failed", message: "Flow execution deadline exceeded." });
    expect(trace.attempts.map((attempt) => attempt.nodeId)).toEqual(["first", "second"]);
  });

  it("before it started anything holds none", async () => {
    const stop = new AbortController();
    stop.abort();
    expect(await runAutomationStudioChildWithBounds(async () => { throw new Error("not run"); }, undefined, stop.signal)).toMatchObject({ status: "cancelled", attempts: [] });
  });

  it("is not changed by what it goes on to do after it was answered", async () => {
    const stop = new AbortController();
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const trace = await runAutomationStudioChildWithBounds((signal, progress) => runAutomationStudioGraph(flow, {
      signal, progress, inputs: { typed: TYPED }, delay: async () => undefined,
      effectDispatcher: async () => {
        stop.abort(new Error("Stopped."));
        await held;
        return { status: "success", route: "success", outputs: {} };
      }
    }), undefined, stop.signal);
    expect(trace.attempts).toEqual([]);
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(trace.attempts).toEqual([]);
  });
});
