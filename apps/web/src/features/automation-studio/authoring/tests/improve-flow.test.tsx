// Improving a Flow that already has steps, from what a person says should
// change. The creation panel refuses such a Flow by design; this is the door
// for it: the person's words are saved as one more required instruction first,
// then the Flow's FluxNode is run so it takes them in. The run is a FluxNode
// run through the SDK client; there is no build endpoint to call.

import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../programs/shared-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../programs/shared-ui")>();
  return { ...actual, Modal: (props: { children: React.ReactNode; title: string }) => <section aria-label={props.title}>{props.children}</section> };
});

import { ImproveFlowPanel } from "../ImproveFlowPanel";
import { blankFlowExplorationRequest, type BlankFlowAuthoringReadiness } from "../blank-flow-authoring-model";
import { authorFlowByRun, saveFlowImprovementInstruction } from "../authoring-commands";
import { existingFlowImprovementRequest, improvementInstruction } from "../existing-flow-improvement";
import { fakeFluxNodeClient } from "../../fluxnode-runs/tests/fake-fluxnode-client";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

/** A Flow a build already wrote: its parent graph is empty, its steps sit in a Subflow behind a Router. */
const builtFlow = {
  flowId: "flow.week-ahead",
  name: "Week ahead",
  nodes: [],
  edges: [],
  metadata: { flowRepresentationVersion: 1, flowRepresentationKind: "orchestration", llmProvider: "deepseek", llmModel: "deepseek-flash", llmSecretKeyId: "key.deepseek" }
};
const built: BlankFlowAuthoringReadiness = { loading: false, instructions: [{ instructionId: "instruction.generation", status: "active" }], router: { routerId: "router.one" }, subflowTotal: 1, error: "" };
const improvementPayload = { projectId: "project.one", flowId: "flow.week-ahead" };
const CHANGE = "Sometimes a What's new announcement covers the queue. When it is showing, close it first; when it is not, go straight to the queue.";
const answered = { ok: true, line: "I got what you asked for, and it was checked once against what you asked.", flowId: builtFlow.flowId, result: {} };

function button(renderer: ReactTestRenderer, text: string) {
  return renderer.root.findAllByType("button").find((candidate) => candidate.children.some((child) => child === text));
}
function renderedText(value: any): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(renderedText).join("");
  return value ? renderedText(value.children) : "";
}
function commands(overrides: Record<string, unknown> = {}) {
  return {
    saveImprovementInstruction: vi.fn(async () => ({ ok: true, payload: { instruction: { instructionId: "instruction.improvement.one", status: "active" } } })),
    improveByRun: vi.fn(async () => answered),
    ...overrides
  } as any;
}
async function mount(improvementCommands: ReturnType<typeof commands>, readiness = built, flow: any = builtFlow) {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ImproveFlowPanel commands={improvementCommands} flow={flow} projectId="project.one" readiness={readiness} />); });
  return { renderer };
}
async function ask(renderer: ReactTestRenderer, text = CHANGE) {
  await act(async () => { renderer.root.findByProps({ "aria-label": "What should change" }).props.onChange({ target: { value: text } }); });
  await act(async () => { await button(renderer, "Improve automation")!.props.onClick(); });
}

describe("improving a Flow that already has steps", () => {
  for (const transition of ["project", "flow", "unmount"] as const) for (const outcome of ["success", "failure", "reject"] as const) {
    it(`ignores late improvement ${outcome} after ${transition}`, async () => {
      let resolve!: (value: any) => void;
      let reject!: (error: Error) => void;
      const pending = new Promise((done, fail) => {
        resolve = done;
        reject = fail;
      });
      const improvementCommands = commands({ improveByRun: vi.fn(() => pending) });
      const { renderer } = await mount(improvementCommands);
      await ask(renderer);
      await act(async () => {
        if (transition === "unmount") renderer.unmount();
        else renderer.update(<ImproveFlowPanel commands={improvementCommands} flow={transition === "flow" ? { ...builtFlow, flowId: "flow.next" } : builtFlow} projectId={transition === "project" ? "project.next" : "project.one"} readiness={built} />);
      });
      await act(async () => {
        if (outcome === "reject") reject(new Error("Old request failed"));
        else resolve(outcome === "success" ? answered : { ok: false, error: "Old request refused" });
        await pending.catch(() => undefined);
      });
      if (transition !== "unmount") {
        expect(renderedText(renderer.toJSON())).not.toContain("I got what you asked for");
        expect(renderer.root.findAllByProps({ role: "alert" })).toHaveLength(0);
        expect(renderer.root.findAllByType("progress")).toHaveLength(0);
        await act(async () => renderer.unmount());
      }
    });
  }

  it("accepts exactly the Flows that already have steps, which are the ones creation refuses", () => {
    expect(existingFlowImprovementRequest("project.one", builtFlow, built)).toEqual({ ok: true, payload: improvementPayload });
    expect(blankFlowExplorationRequest("project.one", builtFlow, built).ok).toBe(false);
    // Blank: creation's subject, not an improvement's.
    expect(existingFlowImprovementRequest("project.one", builtFlow, { ...built, router: null, subflowTotal: 0 }).ok).toBe(false);
    expect(existingFlowImprovementRequest("project.one", builtFlow, { ...built, router: null }).ok).toBe(false);
    expect(existingFlowImprovementRequest("project.one", builtFlow, { ...built, subflowTotal: 0 }).ok).toBe(false);
    // Steps in the parent graph: not an orchestration Flow a build wrote.
    expect(existingFlowImprovementRequest("project.one", { ...builtFlow, nodes: [{ id: "n" }] }, built).ok).toBe(false);
    expect(existingFlowImprovementRequest("project.one", { ...builtFlow, metadata: { ...builtFlow.metadata, llmSecretKeyId: "" } }, built).ok).toBe(false);
    expect(existingFlowImprovementRequest("project.one", builtFlow, { ...built, loading: true }).ok).toBe(false);
    expect(existingFlowImprovementRequest("project.one", builtFlow, { ...built, error: "unreachable" }).ok).toBe(false);
    // No instruction is needed beforehand: the person's words become one.
    expect(existingFlowImprovementRequest("project.one", builtFlow, { ...built, instructions: [] }).ok).toBe(true);
  });

  it("stores the words as a required runtime instruction titled by its opening, so it never names another task", () => {
    expect(improvementInstruction(`  ${CHANGE}  `)).toEqual({
      title: "Improvement: Sometimes a What's new announcement covers the queue.",
      body: CHANGE,
      requirement: "required",
      tags: ["runtime"]
    });
    expect(improvementInstruction("x".repeat(200)).title).toBe(`Improvement: ${"x".repeat(67)}...`);
  });

  it("posts the instruction to save-flow-instruction, then runs the Flow itself", async () => {
    const post = vi.fn(async (_endpoint: string, _payload?: unknown) => ({ ok: true, payload: {} }));
    const api = { get: vi.fn(), post } as any;
    await saveFlowImprovementInstruction(api, { projectId: "p", flowId: "f", instruction: CHANGE });
    await saveFlowImprovementInstruction(api, { projectId: "p", flowId: "f", instruction: "Reworded.", instructionId: "instruction.improvement.one" });
    expect(post.mock.calls[0]).toEqual(["save-flow-instruction", { projectId: "p", flowId: "f", ...improvementInstruction(CHANGE) }]);
    expect(post.mock.calls[1]).toEqual(["save-flow-instruction", { projectId: "p", flowId: "f", instructionId: "instruction.improvement.one", ...improvementInstruction("Reworded.") }]);
    const client = fakeFluxNodeClient();
    const answer = await authorFlowByRun("improve", { projectId: "p", flowId: "f" }, client);
    expect(answer).toMatchObject({ ok: true });
    expect(client.started).toEqual([{ flowId: "f", home: "p", options: { mode: "auto" }, context: { confirmActs: "at_start" } }]);
    expect(post.mock.calls.map((call) => call[0])).toEqual(["save-flow-instruction", "save-flow-instruction"]);
  });

  it("is not offered for a blank Flow", async () => {
    const { renderer } = await mount(commands(), { ...built, router: null, subflowTotal: 0 });
    expect(renderer.toJSON()).toBeNull();
  });

  it("saves the words, then runs the Flow's FluxNode, in that order, with no grant step", async () => {
    const improvementCommands = commands();
    const { renderer } = await mount(improvementCommands);
    await ask(renderer);
    expect(improvementCommands.saveImprovementInstruction).toHaveBeenCalledWith({ projectId: "project.one", flowId: "flow.week-ahead", instruction: CHANGE });
    expect(improvementCommands.improveByRun).toHaveBeenCalledWith({ ...improvementPayload, askPerson: expect.any(Function) });
    expect(improvementCommands.saveImprovementInstruction.mock.invocationCallOrder[0]).toBeLessThan(improvementCommands.improveByRun.mock.invocationCallOrder[0]);
    expect(renderedText(renderer.toJSON())).toContain("I got what you asked for");
  });

  it("sends the start address only when one was typed", async () => {
    const improvementCommands = commands();
    const { renderer } = await mount(improvementCommands);
    await act(async () => renderer.root.findByProps({ "aria-label": "Start address" }).props.onChange({ target: { value: "https://calendar.example/" } }));
    await ask(renderer);
    expect(improvementCommands.improveByRun).toHaveBeenCalledWith({ ...improvementPayload, start: "https://calendar.example/", askPerson: expect.any(Function) });
  });

  it("says why a run could not be made, and a retry of the same words does not save a second instruction", async () => {
    const improveByRun = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: "Say where this should start: the website address it begins on." })
      .mockResolvedValue(answered);
    const improvementCommands = commands({ improveByRun });
    const { renderer } = await mount(improvementCommands);
    await ask(renderer);
    expect(renderedText(renderer.toJSON())).toContain("Say where this should start");
    await ask(renderer);
    expect(improveByRun).toHaveBeenCalledTimes(2);
    expect(improvementCommands.saveImprovementInstruction).toHaveBeenCalledTimes(1);
    expect(renderedText(renderer.toJSON())).toContain("I got what you asked for");
  });

  it("updates the saved instruction when the words change instead of adding another", async () => {
    const improvementCommands = commands({ improveByRun: vi.fn(async () => ({ ok: false, error: "The run could not be started." })) });
    const { renderer } = await mount(improvementCommands);
    await ask(renderer);
    await ask(renderer, "Close the announcement when it shows.");
    expect(improvementCommands.saveImprovementInstruction).toHaveBeenLastCalledWith({ projectId: "project.one", flowId: "flow.week-ahead", instruction: "Close the announcement when it shows.", instructionId: "instruction.improvement.one" });
  });

  it("asks the person when the run needs them, and goes on with what they chose", async () => {
    let answerFromPerson!: Promise<string>;
    const improveByRun = vi.fn(async (request: { askPerson(event: unknown): Promise<string> }) => {
      answerFromPerson = request.askPerson({ type: "person_needed", eventId: "e1", need: "confirm", reason: "The run needs approval to change something that already exists." });
      await answerFromPerson;
      return answered;
    });
    const { renderer } = await mount(commands({ improveByRun }));
    await act(async () => renderer.root.findByProps({ "aria-label": "What should change" }).props.onChange({ target: { value: CHANGE } }));
    await act(async () => {
      button(renderer, "Improve automation")!.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(renderedText(renderer.toJSON())).toContain("change something that already exists");
    await act(async () => {
      button(renderer, "Allow and continue")!.props.onClick();
      await answerFromPerson;
    });
    await expect(answerFromPerson).resolves.toBe("done");
    await act(async () => renderer.unmount());
  });
});

afterEach(() => vi.restoreAllMocks());
