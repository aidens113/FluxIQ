// The pane a person lands on offers the right door for the Flow in front of
// them: describing the job for a blank Flow, improving it for one a build has
// already written. Before t178 a built Flow got a sentence and no way in.
// Both doors are FluxNode runs through the SDK client; a fake client stands in.

import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

const loadReadiness = vi.fn();
vi.mock("../../../runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../runtime")>()),
  useRuntimeExecutionCommands: () => runtimeCommands
}));
vi.mock("../../../data/use-program-transport", () => ({
  useProgramTransport: () => transport
}));

const transport = { get: vi.fn(), post: vi.fn() };
const runtimeCommands = {
  taskInstructions: transport,
  loadReadiness,
  buildByRun: vi.fn(),
  saveGenerationInstruction: vi.fn(),
  exploreByRun: vi.fn()
};

import { FlowEditorView } from "../FlowEditorView";
import { replacePanelFluxNodeClient } from "../../../fluxnode-runs";
import { fakeFluxNodeClient } from "../../../fluxnode-runs/tests/fake-fluxnode-client";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const flow = {
  flowId: "flow.one",
  name: "Earbuds",
  nodes: [],
  edges: [],
  metadata: { flowRepresentationVersion: 1, flowRepresentationKind: "orchestration", llmProvider: "deepseek", llmModel: "deepseek-flash", llmSecretKeyId: "key.deepseek" }
};

async function mount(readiness: Record<string, unknown>) {
  loadReadiness.mockResolvedValue({ instructions: [], router: null, subflowTotal: 0, error: "", ...readiness });
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<FlowEditorView {...({ taskGraph: null, authoringFlow: flow, projectId: "project.one" } as any)} />); });
  return renderer;
}
const sections = (renderer: ReactTestRenderer) => renderer.root.findAll((node) => node.type === "section").map((node) => node.props["aria-label"]);

function answerEndpoints(extra: Record<string, unknown>) {
  transport.post.mockImplementation(async (endpoint: string) => {
    if (endpoint in extra) return extra[endpoint];
    if (endpoint === "get-flow-instruction-readiness") return { ok: true, payload: { ready: false, instructionIds: [] } };
    if (endpoint === "list-recordings") return { ok: true, payload: { recordings: [] } };
    if (endpoint === "save-flow-instruction") return { ok: true, payload: { instruction: { instructionId: "instruction.improvement", status: "active" } } };
    return { ok: true, payload: {} };
  });
}

describe("the Flow editor's start pane", () => {
  afterEach(() => replacePanelFluxNodeClient(null));
  for (const kind of ["blank", "improve"] as const) {
    it(`keeps the ${kind} request after a run that could not be started`, async () => {
      replacePanelFluxNodeClient(fakeFluxNodeClient({ refuseAll: { apiCode: "invalid_request", message: "The run was refused." } }));
      runtimeCommands.saveGenerationInstruction.mockResolvedValue({ ok: true, payload: { instruction: { status: "active" } } });
      runtimeCommands.exploreByRun.mockResolvedValue({ ok: false, error: "The run was refused." });
      answerEndpoints({});
      const renderer = await mount(kind === "blank" ? {} : { router: { routerId: "r" }, subflowTotal: 1 });
      await act(async () => renderer.root.findAllByType("textarea").find((node) => node.props["aria-label"] !== "Automation task")!.props.onChange({ target: { value: "Keep my request" } }));
      await act(async () => renderer.root.findAllByType("button").find((node) => node.children.includes(kind === "blank" ? "Explore and build" : "Improve automation"))!.props.onClick());
      expect(renderer.root.findAllByType("textarea").find((node) => node.props["aria-label"] !== "Automation task")!.props.value).toBe("Keep my request");
      expect(renderer.root.findAllByProps({ role: "alert" })).toHaveLength(1);
      await act(async () => renderer.unmount());
    });
    it(`says how the ${kind} run ended`, async () => {
      const client = fakeFluxNodeClient();
      replacePanelFluxNodeClient(client);
      runtimeCommands.saveGenerationInstruction.mockResolvedValue({ ok: true, payload: { instruction: { status: "active" } } });
      runtimeCommands.exploreByRun.mockResolvedValue({ ok: true, line: "I got what you asked for, and it was checked once against what you asked.", flowId: flow.flowId, result: {} });
      answerEndpoints({});
      const renderer = await mount(kind === "blank" ? {} : { router: { routerId: "r" }, subflowTotal: 1 });
      await act(async () => renderer.root.findAllByType("textarea").find((node) => node.props["aria-label"] !== "Automation task")!.props.onChange({ target: { value: "Do the job" } }));
      const action = kind === "blank" ? "Explore and build" : "Improve automation";
      await act(async () => renderer.root.findAllByType("button").find((node) => node.children.includes(action))!.props.onClick());
      expect(JSON.stringify(renderer.toJSON())).toContain("I got what you asked for");
      if (kind === "improve") expect(client.started[0]).toMatchObject({ flowId: "flow.one", home: "project.one" });
      expect(renderer.root.findAllByType("button").some((node) => node.children.includes("Review suggested change"))).toBe(false);
      await act(async () => renderer.unmount());
    });
  }
  it("offers to improve a Flow a build already wrote", async () => {
    const renderer = await mount({ router: { routerId: "router.one" }, subflowTotal: 1 });
    expect(sections(renderer)).toContain("Improve this automation");
    expect(sections(renderer)).not.toContain("Tell FluxIQ what to automate");
  });

  it("offers to describe the job for a blank Flow, and not to improve it", async () => {
    const renderer = await mount({});
    expect(sections(renderer)).toContain("Tell FluxIQ what to automate");
    expect(sections(renderer)).not.toContain("Improve this automation");
  });
});
