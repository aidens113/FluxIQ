// What each run mode on the Run and test panel asks of the Flow's FluxNode, and what a run that needs the person
// does. Every mode is a FluxNode run: exploring starts fresh, "No LLM intervention" runs only what was saved, the
// rest replay and repair. None is sent with a grant, a PIN or a password.

import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("../RunHistory", () => ({ RunHistory: () => null }));

vi.mock("../../../programs/shared-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../programs/shared-ui")>();
  return {
    ...actual,
    Modal: (props: { children: React.ReactNode; title: string }) => <section aria-label={props.title}>{props.children}</section>
  };
});

import { FlowRunViewContent } from "../FlowRunView";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
// The panel times a live run with `window.setInterval`; this suite runs in Node. Install the stand-in for this file only.
const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
beforeAll(() => { (globalThis as any).window ??= globalThis; });
afterAll(() => { if (!hadWindow) delete (globalThis as any).window; });

const flow = {
  flowId: "flow.diagnosis",
  name: "Diagnosis Flow",
  nodes: [{ id: "start" }],
  interface: { inputs: [] },
  metadata: { llmSecretKeyId: "key.deepseek" }
};

const ended = (over: Record<string, unknown> = {}) => ({
  ok: true,
  result: { runId: "run.one", name: "panel.flow.diagnosis", flowId: flow.flowId, flowPath: "nodes/x", status: "achieved", verdict: { label: "confirmed" }, path: "replayed", cost: { calls: 0, tokens: 0, usd: 0 }, timings: { startedAt: 1, endedAt: 2, durationMs: 1 }, ...over }
});

function button(renderer: ReactTestRenderer, text: string) {
  return renderer.root.findAllByType("button").find((candidate) =>
    candidate.findAll((node) => node.children.some((child) => child === text)).length > 0
  );
}

function commands(overrides: Record<string, unknown> = {}) {
  return {
    loadReadiness: vi.fn(async () => ({ loading: false, instructionReadiness: { ready: true, instructionIds: ["task.one"] }, instructions: [{ status: "active" }], router: null, subflowTotal: 0, error: "" })),
    startRun: vi.fn(async () => ({ ok: true, run: { runId: "run.one", name: "panel.flow.diagnosis" } })),
    followRun: vi.fn(async () => ended()),
    stop: vi.fn(async () => ({ ok: true })),
    ...overrides
  } as any;
}

async function mount(runtimeCommands: ReturnType<typeof commands>) {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<FlowRunViewContent
      commands={runtimeCommands}
      flow={flow}
      models={[]}
      pipelineArtifacts={{ replayResults: [] }}
      policies={[]}
      projectId="project.one"
      runtimeSessions={[]}
      timelines={[]}
    />);
  });
  return renderer;
}

async function runIn(renderer: ReactTestRenderer, mode: string) {
  await act(async () => button(renderer, mode)!.props.onClick());
  await act(async () => button(renderer, "Run")!.props.onClick());
}

describe("Run and test modes as runs of the Flow's FluxNode", () => {
  it("counts a run started by this view before the project summary refreshes", async () => {
    const renderer = await mount(commands());
    await runIn(renderer, "No LLM intervention");
    const header = renderer.root.findByProps({ className: "automation-runtime-stage-header" });
    expect(header.findAllByType("span").at(-1)?.children).toEqual(["1", " ", "run"]);
    await act(async () => renderer.unmount());
  });

  it("runs the default mode as an automatic run: replay what is learned and repair it", async () => {
    const runtimeCommands = commands();
    const renderer = await mount(runtimeCommands);
    await act(async () => button(renderer, "Run")!.props.onClick());
    expect(runtimeCommands.startRun).toHaveBeenCalledTimes(1);
    expect(runtimeCommands.startRun).toHaveBeenCalledWith({ projectId: "project.one", flowId: flow.flowId, inputs: {}, mode: "auto" });
    const sent = runtimeCommands.startRun.mock.calls[0]?.[0];
    for (const key of ["llmExecutionGrantId", "permittedConsequences", "authorizationPassword", "authorizationPin", "runId", "maxSteps", "adaptiveMode", "runIntent"]) expect(sent).not.toHaveProperty(key);
    expect(JSON.stringify(renderer.toJSON())).not.toMatch(/Security PIN|>PIN</u);
    await act(async () => renderer.unmount());
  });

  it("explores fresh for Explore and adapt, and replays only what was saved for No LLM intervention", async () => {
    const runtimeCommands = commands();
    const renderer = await mount(runtimeCommands);
    await runIn(renderer, "Explore and adapt");
    expect(runtimeCommands.startRun).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "explore" }));
    await runIn(renderer, "No LLM intervention");
    expect(runtimeCommands.startRun).toHaveBeenLastCalledWith(expect.objectContaining({ mode: "auto", budgetUsd: 0 }));
    for (const mode of ["Manual approval", "LLM diagnosis", "Diagnose and propose adaptation"]) {
      await runIn(renderer, mode);
      expect(runtimeCommands.startRun).toHaveBeenLastCalledWith({ projectId: "project.one", flowId: flow.flowId, inputs: {}, mode: "auto" });
    }
    await act(async () => renderer.unmount());
  });

  it("shows the run phase while a run is active, then how it ended", async () => {
    let finish!: (value: unknown) => void;
    const runtimeCommands = commands({ followRun: vi.fn(() => new Promise((resolve) => { finish = resolve; })) });
    const renderer = await mount(runtimeCommands);
    await act(async () => button(renderer, "Diagnose and propose adaptation")!.props.onClick());
    await act(async () => {
      button(renderer, "Run")!.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(JSON.stringify(renderer.toJSON())).toContain("Run in progress");
    await act(async () => {
      finish(ended({ status: "budget_out", resumeHandle: "r".repeat(20) }));
      await Promise.resolve();
    });
    expect(JSON.stringify(renderer.toJSON())).toContain("budget_out");
    await act(async () => renderer.unmount());
  });

  it("says why a run could not be started, in the words it was refused with", async () => {
    const runtimeCommands = commands({ startRun: vi.fn(async () => ({ ok: false, error: "Say where this should start: the website address it begins on." })) });
    const renderer = await mount(runtimeCommands);
    await runIn(renderer, "LLM diagnosis");
    expect(JSON.stringify(renderer.toJSON())).toContain("Say where this should start: the website address it begins on.");
    expect(runtimeCommands.followRun).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("asks the person in a window when the run needs them, and answers the run with what they chose", async () => {
    let answerFromPerson!: Promise<string>;
    const followRun = vi.fn(async (_runId: string, options: { askPerson(event: unknown): Promise<string> }) => {
      answerFromPerson = options.askPerson({ type: "person_needed", eventId: "e1", need: "confirm", reason: "The run needs approval to delete something." });
      await answerFromPerson;
      return ended();
    });
    const renderer = await mount(commands({ followRun }));
    await act(async () => {
      button(renderer, "Run")!.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(renderer.root.findAllByProps({ "aria-label": "Confirm Flow action consequences" })).toHaveLength(1);
    expect(JSON.stringify(renderer.toJSON())).toContain("The run needs approval to delete something.");
    await act(async () => {
      button(renderer, "Cancel")!.props.onClick();
      await answerFromPerson;
    });
    await expect(answerFromPerson).resolves.toBe("declined");
    await act(async () => renderer.unmount());
  });
});
