// The Flow editor's Run button: a run of the Flow's FluxNode through the SDK client, with Stop, Take control and
// Return control from the run's own calls, and its live or offline state as plain words.

import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: (props: { href: string; children: React.ReactNode }) => <a href={props.href}>{props.children}</a> }));
vi.mock("../../../programs/shared-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../programs/shared-ui")>();
  return { ...actual, Modal: (props: { children: React.ReactNode; title: string }) => <section aria-label={props.title}>{props.children}</section> };
});

import { replacePanelFluxNodeClient } from "../../../automation-studio/fluxnode-runs";
import { fakeFluxNodeClient } from "../../../automation-studio/fluxnode-runs/tests/fake-fluxnode-client";
import { RunControl } from "../RunControl";
import { useRun } from "../use-run";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => replacePanelFluxNodeClient(null));

const flow = { projectId: "p1", flowId: "f1" };

function gated(events: Array<Record<string, unknown>>, ended: Record<string, unknown> = {}) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const client = fakeFluxNodeClient({ events, result: ended });
  const follow = client.follow.bind(client);
  (client as any).follow = async function* (runId: string, after?: number, signal?: AbortSignal) {
    for await (const event of follow(runId, after, signal)) {
      if (event.type === "ended") await gate;
      yield event;
    }
  };
  return { client, release: () => release() };
}

function Harness(props: { needs?: any[]; onEnded?: () => void; capture?: (run: ReturnType<typeof useRun>) => void }) {
  const run = useRun(flow, props.onEnded ?? (() => undefined));
  props.capture?.(run);
  return <RunControl run={run.run} needs={props.needs ?? []} ask={run.ask} cancel={run.cancel} start={(inputs) => void run.start(inputs)} stop={() => void run.stop()} takeControl={() => void run.takeControl()} returnControl={() => void run.returnControl()} carriedOn={(runId) => void run.follow(runId)} person={run.person} />;
}

function button(renderer: ReactTestRenderer, label: string) {
  return renderer.root.findAllByType("button").find((candidate) => candidate.children.some((child) => child === label || (typeof child === "string" && child.includes(label))));
}
function text(renderer: ReactTestRenderer): string {
  const parts: string[] = [];
  const walk = (node: any) => { if (typeof node === "string") parts.push(node); else if (node?.children) node.children.forEach(walk); };
  walk(renderer.toJSON() as any);
  return parts.join("");
}

describe("running a Flow from the editor", () => {
  it("starts the Flow's FluxNode and says how it ended, with a link to the run", async () => {
    const client = fakeFluxNodeClient();
    replacePanelFluxNodeClient(client);
    const onEnded = vi.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<Harness onEnded={onEnded} />); });
    await act(async () => { button(renderer, "Run")!.props.onClick(); });
    expect(client.started[0]).toMatchObject({ flowId: "f1", home: "p1" });
    expect(client.started[0]).not.toHaveProperty("inputs");
    expect(text(renderer)).toContain("The run ended: Passed.");
    expect(renderer.root.findByType("a").props.href).toBe("/runs/run-1");
    expect(onEnded).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("says in words why a run could not be started", async () => {
    replacePanelFluxNodeClient(fakeFluxNodeClient({ refuseAll: { apiCode: "forbidden", message: "This person may not run FluxNodes." } }));
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<Harness />); });
    await act(async () => { button(renderer, "Run")!.props.onClick(); });
    expect(text(renderer)).toContain("The Flow could not be run: This person may not run FluxNodes.");
    await act(async () => renderer.unmount());
  });

  it("says each ending in plain words, none as a failure", async () => {
    for (const [status, words] of [["budget_out", "Ran out of budget"], ["stopped", "Stopped"], ["waiting_for_person", "Waiting for you"]] as const) {
      replacePanelFluxNodeClient(fakeFluxNodeClient({ result: { status, ...(status === "waiting_for_person" ? { waitingFor: "Sign in.", resumeHandle: "h".repeat(20) } : status === "budget_out" ? { resumeHandle: "h".repeat(20) } : {}) } }));
      let renderer!: ReactTestRenderer;
      await act(async () => { renderer = create(<Harness />); });
      await act(async () => { button(renderer, "Run")!.props.onClick(); });
      expect(text(renderer)).toContain(`The run ended: ${words}.`);
      await act(async () => renderer.unmount());
    }
  });

  it("shows whether the run is live or offline while it goes, and Stop, Take control and Return control are the run's own", async () => {
    const { client, release } = gated([{ type: "offline", phase: "started", scope: "after_draft" }]);
    replacePanelFluxNodeClient(client);
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<Harness />); });
    await act(async () => {
      button(renderer, "Run")!.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(text(renderer)).toContain("Running the whole Flow. Offline: Checking the saved steps against earlier recordings.");

    await act(async () => {

      button(renderer, "Take control")!.props.onClick();

      await new Promise((resolve) => setTimeout(resolve, 0));

    });
    expect(client.controls).toEqual([{ runId: "run-1", action: "take_over" }]);
    expect(text(renderer)).toContain("You have the page.");
    expect(button(renderer, "Return control")).toBeDefined();

    await act(async () => {

      button(renderer, "Return control")!.props.onClick();

      await new Promise((resolve) => setTimeout(resolve, 0));

    });
    expect(client.controls).toEqual([{ runId: "run-1", action: "take_over" }, { runId: "run-1", action: "hand_back" }]);

    await act(async () => {

      button(renderer, "Stop")!.props.onClick();

      await new Promise((resolve) => setTimeout(resolve, 0));

    });
    expect(client.stopped).toEqual(["run-1"]);
    await act(async () => {
      release();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(text(renderer)).toContain("The run ended");
    await act(async () => renderer.unmount());
  });

  it("asks for the Flow's inputs first, and starts with them", async () => {
    const client = fakeFluxNodeClient();
    replacePanelFluxNodeClient(client);
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<Harness needs={[{ id: "query", name: "Query", type: "text", required: true }]} />); });
    await act(async () => { button(renderer, "Run")!.props.onClick(); });
    expect(client.started).toHaveLength(0);
    await act(async () => { renderer.root.findByType("input").props.onChange({ target: { value: "kettle" } }); });
    await act(async () => { renderer.root.findByType("form").props.onSubmit({ preventDefault() {} }); });
    expect(client.started[0]).toMatchObject({ flowId: "f1", home: "p1", inputs: { query: "kettle" } });
    await act(async () => renderer.unmount());
  });

  it("asks the person in a window when the run needs them, and answers the run with what they chose", async () => {
    const client = fakeFluxNodeClient({ events: [{ type: "person_needed", eventId: "e1", need: "confirm", reason: "The run needs approval to change something." }] });
    replacePanelFluxNodeClient(client);
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(<Harness />); });
    await act(async () => {
      button(renderer, "Run")!.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(text(renderer)).toContain("The run needs approval to change something.");
    await act(async () => {
      button(renderer, "Allow and continue")!.props.onClick();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(client.answers).toEqual([{ runId: "run-1", answer: { type: "person_answer", eventId: "e1", outcome: "done" } }]);
    await act(async () => renderer.unmount());
  });
});
