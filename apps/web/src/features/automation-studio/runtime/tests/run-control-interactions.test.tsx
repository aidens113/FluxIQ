// The run panel's Take control and Return control, and its plain live/offline state (RunControlBar.tsx,
// useRunControl.ts, and their wiring in FlowRunView.tsx), against a fake FluxNode run: the commands are the
// run's start, follow, take-over and hand-back, never a runtime-session endpoint.

import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("../RunHistory", () => ({ RunHistory: () => null }));

import { FlowRunViewContent } from "../FlowRunView";
import { automationStudioActionSnapshot, invokeAutomationStudioRuntimeAction, resetAutomationStudioActionsForTests } from "../../workspace/studio-action-registry";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
// The panel times a live run with `window.setInterval`; this suite runs in Node. Install the
// stand-ins for this file only, so they do not leak into suites that test for their absence.
const installed = ["window", "addEventListener", "removeEventListener"] as const;
const before = new Map(installed.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
beforeAll(() => {
  const target = globalThis as any;
  target.window ??= globalThis;
  target.addEventListener ??= () => undefined;
  target.removeEventListener ??= () => undefined;
});
afterAll(() => {
  for (const key of installed) {
    const descriptor = before.get(key);
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as any)[key];
  }
});

const flow = { flowId: "flow.sign-in", name: "Sign in and export", nodes: [{ id: "start" }], interface: { inputs: [] }, metadata: {} };

const ENDED = { runId: "run.live", name: "panel.flow.sign-in", flowId: flow.flowId, flowPath: "nodes/panel.flow.sign-in", status: "achieved", verdict: { label: "confirmed" }, path: "replayed", cost: { calls: 0, tokens: 0, usd: 0 }, timings: { startedAt: 1, endedAt: 2, durationMs: 1 } };

function fakeRun() {
  let finish!: (value: unknown) => void;
  let emit: (event: unknown) => void = () => undefined;
  const commands = {
    loadReadiness: vi.fn(async () => ({ loading: false, instructionReadiness: { ready: true, instructionIds: ["task.one"] }, instructions: [{ status: "active" }], router: null, subflowTotal: 0, error: "" })),
    startRun: vi.fn(async () => ({ ok: true, run: { runId: "run.live", name: "panel.flow.sign-in" } })),
    followRun: vi.fn((_runId: string, options?: { onEvent?(event: unknown): void }) => {
      emit = (event) => options?.onEvent?.(event);
      return new Promise((resolve) => { finish = resolve; });
    }),
    stop: vi.fn(async () => ({ ok: true })),
    takeOver: vi.fn(async () => ({ ok: true })),
    handBack: vi.fn(async () => ({ ok: true }))
  };
  return { commands, emit: (event: unknown) => emit(event), finish: () => finish({ ok: true, result: ENDED }) };
}

function text(renderer: ReactTestRenderer): string {
  const parts: string[] = [];
  const walk = (node: any) => { if (typeof node === "string") parts.push(node); else if (node?.children) node.children.forEach(walk); };
  walk(renderer.toJSON() as any);
  return parts.join(" ");
}

function button(renderer: ReactTestRenderer, label: string) {
  return renderer.root.findAll((node) => node.type === "button" && node.props.children === label)[0];
}

async function startRun(core: ReturnType<typeof fakeRun>) {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<FlowRunViewContent commands={core.commands as any} flow={flow} models={[]} pipelineArtifacts={{ replayResults: [] }} policies={[]} projectId="project.one" runtimeSessions={[]} timelines={[]} />);
  });
  await act(async () => { button(renderer, "Run")!.props.onClick(); });
  return renderer;
}

describe("taking over a run from the run panel", () => {
  const mounted: ReactTestRenderer[] = [];
  afterEach(() => { for (const renderer of mounted.splice(0)) act(() => renderer.unmount()); resetAutomationStudioActionsForTests(); });

  it("starts the Flow's FluxNode with the Flow named, and offers Take control while it goes", async () => {
    const core = fakeRun();
    const renderer = await startRun(core);
    mounted.push(renderer);
    expect(core.commands.startRun).toHaveBeenCalledWith({ projectId: "project.one", flowId: flow.flowId, inputs: {}, mode: "auto" });
    expect(core.commands.followRun).toHaveBeenCalledWith("run.live", expect.objectContaining({ onEvent: expect.any(Function) }));
    expect(button(renderer, "Take control")?.props.disabled).toBe(false);
    expect(automationStudioActionSnapshot().runtime?.canPause).toBe(true);
    await act(async () => { core.finish(); });
  });

  it("says the person has the page only once the take-over was accepted, and hands it back", async () => {
    const core = fakeRun();
    const renderer = await startRun(core);
    mounted.push(renderer);

    await act(async () => { button(renderer, "Take control")!.props.onClick(); });
    expect(core.commands.takeOver).toHaveBeenCalledWith("run.live");
    expect(text(renderer)).toContain("You have the page");
    expect(button(renderer, "Return control to FluxIQ")).toBeDefined();
    expect(button(renderer, "Take control")).toBeUndefined();

    await act(async () => { button(renderer, "Return control to FluxIQ")!.props.onClick(); });
    expect(core.commands.handBack).toHaveBeenCalledWith("run.live");
    expect(button(renderer, "Take control")).toBeDefined();
    await act(async () => { core.finish(); });
    expect(button(renderer, "Take control")).toBeUndefined();
  });

  it("keeps the page with FluxIQ and says why when the take-over is refused", async () => {
    const core = fakeRun();
    core.commands.takeOver.mockResolvedValueOnce({ ok: false, error: "That run is not live." } as any);
    const renderer = await startRun(core);
    mounted.push(renderer);
    await act(async () => { button(renderer, "Take control")!.props.onClick(); });
    expect(text(renderer)).toContain("That run is not live.");
    expect(button(renderer, "Take control")).toBeDefined();
    await act(async () => { core.finish(); });
  });

  it("shows whether the run works live or checks itself offline, as plain words", async () => {
    const core = fakeRun();
    const renderer = await startRun(core);
    mounted.push(renderer);
    expect(text(renderer)).toContain("Live");
    await act(async () => { core.emit({ type: "offline", runId: "run.live", seq: 1, at: 1, phase: "started", scope: "after_draft" }); });
    expect(text(renderer)).toContain("Offline");
    expect(text(renderer)).toContain("Checking the saved steps against earlier recordings.");
    await act(async () => { core.emit({ type: "offline", runId: "run.live", seq: 2, at: 2, phase: "ended", scope: "after_draft", note: "All recordings passed." }); });
    expect(text(renderer)).toContain("Live");
    expect(text(renderer)).toContain("All recordings passed.");
    await act(async () => { core.finish(); });
  });

  it("takes over from the workspace header's runtime action", async () => {
    const core = fakeRun();
    const renderer = await startRun(core);
    mounted.push(renderer);
    await act(async () => { invokeAutomationStudioRuntimeAction("pause"); });
    expect(core.commands.takeOver).toHaveBeenCalledTimes(1);
    await act(async () => { core.finish(); });
  });

  it("stops the run through the run's own stop", async () => {
    const core = fakeRun();
    const renderer = await startRun(core);
    mounted.push(renderer);
    await act(async () => { button(renderer, "Stop")!.props.onClick(); });
    expect(core.commands.stop).toHaveBeenCalledWith("run.live");
    await act(async () => { core.finish(); });
  });

  it("shows no run controls on a host that cannot hand a run's page over", async () => {
    const core = fakeRun();
    const { takeOver: _take, handBack: _back, ...withoutControl } = core.commands;
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<FlowRunViewContent commands={withoutControl as any} flow={flow} models={[]} pipelineArtifacts={{ replayResults: [] }} policies={[]} projectId="project.one" runtimeSessions={[]} timelines={[]} />);
    });
    mounted.push(renderer);
    await act(async () => { button(renderer, "Run")!.props.onClick(); });
    expect(button(renderer, "Take control")).toBeUndefined();
    expect(automationStudioActionSnapshot().runtime?.canPause).toBe(false);
    await act(async () => { core.finish(); });
  });
});
