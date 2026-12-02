import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../programs/shared-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../programs/shared-ui")>();
  return { ...actual, Modal: (props: { children: React.ReactNode; title: string }) => <section aria-label={props.title}>{props.children}</section> };
});

import { BlankFlowAuthoringPanel } from "../BlankFlowAuthoringPanel";
import { AUTOMATION_LLM_PROGRESS_LABELS, blankFlowAuthoringRequest, blankFlowExplorationRequest } from "../blank-flow-authoring-model";
import { authorFlowByRun, saveFlowGenerationInstruction } from "../authoring-commands";
import { replacePanelFluxNodeClient } from "../../fluxnode-runs";
import { fakeFluxNodeClient } from "../../fluxnode-runs/tests/fake-fluxnode-client";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const flow = {
  flowId: "flow.blank",
  name: "Blank Flow",
  nodes: [],
  edges: [],
  metadata: {
    flowRepresentationVersion: 1,
    flowRepresentationKind: "orchestration",
    llmProvider: "deepseek",
    llmModel: "deepseek-flash",
    llmSecretKeyId: "key.deepseek"
  }
};
const readiness = { instructionReadiness: { ready: true, instructionIds: ["instruction.one"] }, loading: false, instructions: [{ instructionId: "instruction.one", status: "active" }], router: null, subflowTotal: 0, error: "" };
// A build names only the Flow: nothing is preflighted, issued or confirmed first.
const buildPayload = { projectId: "project.one", flowId: "flow.blank" };
const answered = { ok: true, line: "I got what you asked for, and it was checked once against what you asked.", flowId: "flow.blank", result: {} };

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
    buildByRun: vi.fn(async () => answered),
    saveGenerationInstruction: vi.fn(async () => ({ ok: true, payload: { instruction: { instructionId: "instruction.generation", status: "active" } } })),
    exploreByRun: vi.fn(async () => answered),
    ...overrides
  } as any;
}
async function mount(authoringCommands: ReturnType<typeof commands>, authoringReadiness = readiness, authoringFlow: any = flow) {
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<BlankFlowAuthoringPanel commands={authoringCommands} flow={authoringFlow} projectId="project.one" readiness={authoringReadiness} />); });
  return { renderer };
}

describe("blank Flow instruction authoring", () => {
  afterEach(() => replacePanelFluxNodeClient(null));

  for (const transition of ["project", "flow", "unmount"] as const) for (const outcome of ["success", "failure", "reject"] as const) {
    it(`ignores late ${outcome} after ${transition} during exploration`, async () => {
      let resolve!: (value: any) => void;
      let reject!: (error: Error) => void;
      const pending = new Promise((done, fail) => {
        resolve = done;
        reject = fail;
      });
      const authoringCommands = commands({ exploreByRun: vi.fn(() => pending) });
      const { renderer } = await mount(authoringCommands);
      await act(async () => renderer.root.findByProps({ "aria-label": "Website task" }).props.onChange({ target: { value: "Original request" } }));
      await act(async () => button(renderer, "Explore and build")!.props.onClick());
      await act(async () => {
        if (transition === "unmount") renderer.unmount();
        else renderer.update(<BlankFlowAuthoringPanel commands={authoringCommands} flow={transition === "flow" ? { ...flow, flowId: "flow.next" } : flow} projectId={transition === "project" ? "project.next" : "project.one"} readiness={readiness} />);
      });
      await act(async () => {
        if (outcome === "reject") reject(new Error("Old request failed"));
        else resolve(outcome === "success" ? answered : { ok: false, error: "Old request refused" });
        await pending.catch(() => undefined);
      });
      if (transition !== "unmount") {
        expect(renderedText(renderer.toJSON())).not.toContain("I got what you asked for");
        expect(renderer.root.findAllByProps({ role: "alert" })).toHaveLength(0);
        expect(button(renderer, "Explore and build")!.props.disabled).toBe(true);
        expect(renderer.root.findAllByType("progress")).toHaveLength(0);
        expect(renderer.root.findByProps({ "aria-label": "Website task" }).props.disabled).toBe(false);
        await act(async () => renderer.unmount());
      }
    });
  }

  it("offers a build for a blank Flow with a model key, naming only the Flow", () => {
    expect(blankFlowAuthoringRequest("project.one", flow, readiness)).toEqual({ ok: true, payload: buildPayload });
    expect(blankFlowAuthoringRequest("project.one", { ...flow, nodes: [{ id: "start" }] }, readiness).ok).toBe(false);
    expect(blankFlowAuthoringRequest("project.one", flow, { ...readiness, instructionReadiness: { ready: false, instructionIds: [] }, instructions: [] }).ok).toBe(false);
    expect(blankFlowExplorationRequest("project.one", flow, { ...readiness, instructionReadiness: { ready: false, instructionIds: [] }, instructions: [] })).toEqual({ ok: true, payload: buildPayload });
    expect(blankFlowAuthoringRequest("project.one", flow, { ...readiness, subflowTotal: 1 }).ok).toBe(false);
    expect(blankFlowAuthoringRequest("project.one", { ...flow, metadata: { ...flow.metadata, llmSecretKeyId: "" } }, readiness).ok).toBe(false);
    expect(AUTOMATION_LLM_PROGRESS_LABELS).toEqual({ checkingPriorEvidence: "Checking prior evidence", inspectingLiveTarget: "Inspecting live target", generatingProposal: "Generating proposal", readyForReview: "Ready for review" });
  });

  it("builds on one press, with the start address only when one was typed, and says how the run ended", async () => {
    const authoringCommands = commands();
    const { renderer } = await mount(authoringCommands);
    await act(async () => button(renderer, "Build from active instructions")!.props.onClick());
    expect(authoringCommands.buildByRun).toHaveBeenCalledTimes(1);
    expect(authoringCommands.buildByRun).toHaveBeenCalledWith({ ...buildPayload, askPerson: expect.any(Function) });
    expect(renderedText(renderer.toJSON())).toContain("I got what you asked for");
    expect(JSON.stringify(renderer.toJSON())).not.toMatch(/Security PIN|>PIN</u);

    await act(async () => renderer.root.findByProps({ "aria-label": "Start address" }).props.onChange({ target: { value: " https://shop.example/ " } }));
    await act(async () => button(renderer, "Build from active instructions")!.props.onClick());
    expect(authoringCommands.buildByRun).toHaveBeenLastCalledWith({ ...buildPayload, start: "https://shop.example/", askPerson: expect.any(Function) });
    await act(async () => renderer.unmount());
  });

  it("names the Flow the run saved when it is not the one on screen", async () => {
    const authoringCommands = commands({ buildByRun: vi.fn(async () => ({ ...answered, flowId: "flow.made-by-the-run" })) });
    const { renderer } = await mount(authoringCommands);
    await act(async () => button(renderer, "Build from active instructions")!.props.onClick());
    expect(renderedText(renderer.toJSON())).toContain("It is saved as the Flow flow.made-by-the-run.");
    await act(async () => renderer.unmount());
  });

  it("says why a run could not be made, in the words it was refused with", async () => {
    const authoringCommands = commands({ buildByRun: vi.fn(async () => ({ ok: false, error: "Say where this should start: the website address it begins on." })) });
    const { renderer } = await mount(authoringCommands);
    await act(async () => button(renderer, "Build from active instructions")!.props.onClick());
    expect(renderer.root.findByProps({ role: "alert" }).children.join("")).toBe("Say where this should start: the website address it begins on.");
    await act(async () => renderer.unmount());
  });

  it("saves a bounded task before website exploration, then explores with the person's words", async () => {
    const authoringCommands = commands();
    const { renderer } = await mount(authoringCommands);
    const textarea = renderer.root.findByProps({ "aria-label": "Website task" });
    expect(textarea.props.maxLength).toBe(4_000);
    await act(async () => textarea.props.onChange({ target: { value: "  Complete checkout and capture the total.  " } }));
    await act(async () => button(renderer, "Explore and build")!.props.onClick());
    expect(authoringCommands.saveGenerationInstruction).toHaveBeenCalledWith({ projectId: "project.one", flowId: "flow.blank", instruction: "Complete checkout and capture the total." });
    expect(authoringCommands.exploreByRun).toHaveBeenCalledWith({ ...buildPayload, askPerson: expect.any(Function) });
    expect(authoringCommands.saveGenerationInstruction.mock.invocationCallOrder[0]).toBeLessThan(authoringCommands.exploreByRun.mock.invocationCallOrder[0]!);
    expect(renderedText(renderer.toJSON())).toContain("I got what you asked for");
    await act(async () => renderer.unmount());
  });

  it("tells the user what bounds an exploration instead of promising a call count", async () => {
    const { renderer } = await mount(commands(), { ...readiness, instructionReadiness: { ready: false, instructionIds: [] }, instructions: [] });
    const bounds = renderer.root.findAllByType("small").map((node) => renderedText(node)).find((text) => text.includes("spending limit"));
    expect(bounds).toBe("The model is asked as many times as the exploration needs. It stops when it has what you asked for, when you stop it, or at the spending limit set for this automation, whichever comes first.");
    expect(renderedText(renderer.toJSON())).not.toMatch(/Up to \d+ model calls/u);
    await act(async () => renderer.unmount());
  });

  it("offers website exploration before a Flow has an active instruction", async () => {
    const { renderer } = await mount(commands(), { ...readiness, instructionReadiness: { ready: false, instructionIds: [] }, instructions: [] });
    expect(button(renderer, "Explore and build")).toBeDefined();
    expect(button(renderer, "Build from active instructions")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("shows accessible progress while the exploration runs", async () => {
    let finishExploration!: (value: unknown) => void;
    const exploreByRun = vi.fn(() => new Promise((resolve) => { finishExploration = resolve; }));
    const { renderer } = await mount(commands({ exploreByRun }));
    await act(async () => renderer.root.findByProps({ "aria-label": "Website task" }).props.onChange({ target: { value: "Complete checkout" } }));
    await act(async () => {
      button(renderer, "Explore and build")!.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(JSON.stringify(renderer.toJSON())).toContain("Browser actions happen on the connected website");
    expect(renderer.root.findByProps({ "aria-label": "Inspecting live target" }).type).toBe("progress");
    await act(async () => {
      finishExploration(answered);
      await Promise.resolve();
    });
    await act(async () => renderer.unmount());
  });

  it("asks the person in a window when the run needs them, and answers the run with what they chose", async () => {
    let answerFromPerson!: Promise<string>;
    const exploreByRun = vi.fn(async (request: { askPerson(event: unknown): Promise<string> }) => {
      answerFromPerson = request.askPerson({ type: "person_needed", eventId: "e1", need: "confirm", reason: "The run needs approval to change something that already exists." });
      await answerFromPerson;
      return answered;
    });
    const { renderer } = await mount(commands({ exploreByRun }));
    await act(async () => renderer.root.findByProps({ "aria-label": "Website task" }).props.onChange({ target: { value: "Update the saved shipping address" } }));
    await act(async () => {
      button(renderer, "Explore and build")!.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(renderer.root.findAllByProps({ "aria-label": "Confirm Flow action consequences" })).toHaveLength(1);
    expect(renderedText(renderer.toJSON())).toContain("change something that already exists");
    await act(async () => {
      button(renderer, "Allow and continue")!.props.onClick();
      await answerFromPerson;
    });
    await expect(answerFromPerson).resolves.toBe("done");
    expect(renderer.root.findAllByProps({ "aria-label": "Confirm Flow action consequences" })).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("answers a run declined when the person cancels its question", async () => {
    let answerFromPerson!: Promise<string>;
    const exploreByRun = vi.fn(async (request: { askPerson(event: unknown): Promise<string> }) => {
      answerFromPerson = request.askPerson({ type: "person_needed", eventId: "e1", need: "confirm", reason: "Allow a change?" });
      await answerFromPerson;
      return answered;
    });
    const { renderer } = await mount(commands({ exploreByRun }));
    await act(async () => renderer.root.findByProps({ "aria-label": "Website task" }).props.onChange({ target: { value: "Change the address" } }));
    await act(async () => {
      button(renderer, "Explore and build")!.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      button(renderer, "Cancel")!.props.onClick();
      await answerFromPerson;
    });
    await expect(answerFromPerson).resolves.toBe("declined");
    await act(async () => renderer.unmount());
  });
});

describe("the authoring commands are FluxNode runs of the Flow on screen", () => {
  afterEach(() => replacePanelFluxNodeClient(null));

  it("saves the generation instruction through the program endpoint it always used", async () => {
    const post = vi.fn(async () => ({ ok: true }));
    await saveFlowGenerationInstruction({ post } as any, { projectId: "project.one", flowId: "flow.blank", instruction: "Complete checkout" });
    expect(post).toHaveBeenCalledWith("save-flow-generation-instruction", { projectId: "project.one", flowId: "flow.blank", instruction: "Complete checkout" });
  });

  it("builds by running the Flow itself (the flow variant, home the person's project), and says how it ended", async () => {
    const client = fakeFluxNodeClient();
    const answer = await authorFlowByRun("build", { projectId: "project.one", flowId: "flow.blank", start: "https://shop.example/" }, client);
    expect(answer).toMatchObject({ ok: true, flowId: "flow.blank", line: expect.stringContaining("I got what you asked for") });
    expect(client.started).toEqual([{ flowId: "flow.blank", home: "project.one", start: "https://shop.example/", options: { mode: "auto" }, context: { confirmActs: "at_start" } }]);
  });

  it("explores fresh", async () => {
    const client = fakeFluxNodeClient();
    await authorFlowByRun("explore", { projectId: "project.one", flowId: "flow.blank" }, client);
    expect(client.started[0]).toMatchObject({ flowId: "flow.blank", home: "project.one", options: { mode: "explore" } });
    expect(client.started[0]).not.toHaveProperty("start");
  });

  it("says why a run was refused, in the server's words", async () => {
    const client = fakeFluxNodeClient({ refuseAll: { apiCode: "invalid_request", message: "Say where this should start: the website address it begins on." } });
    expect(await authorFlowByRun("build", { projectId: "project.one", flowId: "flow.blank" }, client)).toEqual({ ok: false, error: "Say where this should start: the website address it begins on." });
  });

  it("answers each moment that needs the person through the run's answer", async () => {
    const client = fakeFluxNodeClient({ events: [{ type: "person_needed", eventId: "e1", need: "confirm", reason: "Allow a change?" }] });
    const askPerson = vi.fn(async () => "done" as const);
    await authorFlowByRun("build", { projectId: "project.one", flowId: "flow.blank", askPerson }, client);
    expect(askPerson).toHaveBeenCalledTimes(1);
    expect(client.answers).toEqual([{ runId: "run-1", answer: { type: "person_answer", eventId: "e1", outcome: "done" } }]);
  });
});
