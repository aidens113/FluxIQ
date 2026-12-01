import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { RuntimeExecutionCommands } from "../runtime-host";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("../RunHistory", () => ({ RunHistory: () => null }));

import { FlowRunViewContent, RuntimePostRunSummary } from "../FlowRunView";
import { flowRunSummary } from "../../fluxnode-runs";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// The panel times work with `window`; this suite runs in Node. Install it for this file only,
// so a global `window` does not leak into suites that test for its absence.
const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
const previousWindow = (globalThis as any).window;
beforeAll(() => { Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: globalThis }); });
afterAll(() => {
  if (hadWindow) Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: previousWindow });
  else delete (globalThis as any).window;
});

function button(renderer: ReactTestRenderer, label: string) {
  return renderer.root.findAllByType("button").find((candidate) => candidate.children.includes(label))!;
}

const flow = { flowId: "flow.bulletin", nodes: [{ id: "read" }], interface: { inputs: [] }, metadata: {} };

const result = (over: Record<string, unknown> = {}) => ({
  runId: "run.one",
  name: "panel.flow.bulletin",
  flowId: flow.flowId,
  flowPath: "nodes/panel.flow.bulletin",
  status: "achieved",
  verdict: { label: "confirmed" },
  path: "replayed",
  cost: { calls: 0, tokens: 0, usd: 0 },
  timings: { startedAt: 1, endedAt: 2, durationMs: 1 },
  ...over
}) as any;

function commands(ended: unknown): RuntimeExecutionCommands {
  return {
    loadReadiness: vi.fn(async () => ({ error: "", instructions: [], instructionReadiness: { ready: true, instructionIds: ["task.one"] }, router: null, subflowTotal: 0 })),
    startRun: vi.fn(async () => ({ ok: true as const, run: { runId: "run.one", name: "panel.flow.bulletin" } })),
    followRun: vi.fn(async () => ended as any),
    stop: vi.fn(async () => ({ ok: true as const })),
    buildByRun: vi.fn(async () => ({ ok: false as const, error: "" })),
    saveGenerationInstruction: vi.fn(async () => ({ ok: true, payload: {} })),
    exploreByRun: vi.fn(async () => ({ ok: false as const, error: "" }))
  };
}

describe("the ending of a run", () => {
  it("shows how the run ended, its path and its cost once the FluxNode run is over", async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<FlowRunViewContent commands={commands({ ok: true, result: result({ path: "repaired", cost: { calls: 3, tokens: 900, usd: 0.0345 } }) })} flow={flow} models={[]} pipelineArtifacts={{ replayResults: [] }} policies={[]} projectId="project.one" runtimeSessions={[]} timelines={[]} />); });
    await act(async () => button(renderer, "Run").props.onClick());
    const summary = renderer.root.findByType(RuntimePostRunSummary).props.result;
    expect(summary.runtimeSession).toEqual({ runId: "run.one", flowId: "flow.bulletin", status: "achieved" });
    expect(summary.path).toBe("repaired");
    const rendered = JSON.stringify(renderer.toJSON());
    expect(rendered).toContain("This run repaired the steps it had learned where the page had changed, and kept the repair for next time.");
    expect(rendered).toContain("$0.03");
    await act(async () => renderer.unmount());
  });

  it("says in the run's own words when the run could not be followed to its end", async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<FlowRunViewContent commands={commands({ ok: false, error: "The run's progress stopped before it ended. Open Previous Runs to see how it ended." })} flow={flow} models={[]} pipelineArtifacts={{ replayResults: [] }} policies={[]} projectId="project.one" runtimeSessions={[]} timelines={[]} />); });
    await act(async () => button(renderer, "Run").props.onClick());
    expect(renderer.root.findAllByType(RuntimePostRunSummary)).toHaveLength(0);
    expect(JSON.stringify(renderer.toJSON())).toContain("The run's progress stopped before it ended.");
    await act(async () => renderer.unmount());
  });
});

describe("post-run explanation", () => {
  for (const [path, words] of [
    ["replayed", "This run replayed the steps it had already learned."],
    ["repaired", "This run repaired the steps it had learned where the page had changed, and kept the repair for next time."],
    ["explored", "This run explored the site and kept what it learned for next time."]
  ] as const) {
    it(`explains a ${path} run`, async () => {
      let renderer!: ReactTestRenderer;
      await act(async () => { renderer = create(<RuntimePostRunSummary result={flowRunSummary(result({ path }))} />); });
      expect(JSON.stringify(renderer.toJSON())).toContain(words);
      await act(async () => renderer.unmount());
    });
  }

  it("shows a run waiting for the person with what it waits for", async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<RuntimePostRunSummary result={flowRunSummary(result({ status: "waiting_for_person", waitingFor: "Sign in, then press Done.", resumeHandle: "h".repeat(20) }))} />); });
    const rendered = JSON.stringify(renderer.toJSON());
    expect(rendered).toContain("waiting_for_person");
    expect(rendered).toContain("Sign in, then press Done.");
    await act(async () => renderer.unmount());
  });

  it("keeps a missing path unknown", async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<RuntimePostRunSummary result={{ runtimeSession: { runId: "run.one" } }} />); });
    expect(JSON.stringify(renderer.toJSON())).toContain("How this run got its result is not available.");
    await act(async () => renderer.unmount());
  });
});
