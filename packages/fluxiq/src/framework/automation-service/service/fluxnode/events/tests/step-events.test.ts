// What a FluxNode run tells from the activity stream: every row on its own project and Flow as an `activity`
// event, steps as before, offline passes as `offline` events, in the order the hub emitted them.
import { afterEach, describe, expect, it } from "vitest";
import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import { FLUXNODE_ACTIVITY_KINDS, parseFluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { automationStudioActivityHub } from "../../../../../../runtime/activity/index.ts";
import { FluxNodeRun } from "../../fluxnode-run.ts";
import { fluxNodeStepEvents } from "../step-events.ts";

type Row = Omit<ClientGatewayActivity, "activityId" | "sequence" | "at" | "subject" | "phase" | "label"> & { label?: string; projectId?: string; flowId?: string };
const stops: Array<() => void> = [];
afterEach(() => { while (stops.length) stops.pop()!(); });

function start() {
  const run = new FluxNodeRun("run.1", { name: "n", specHash: "h", projectId: "p", flowId: "f", flowPath: "x" }, { inputs: {} }, "events", () => 1_000);
  stops.push(fluxNodeStepEvents(run));
  return run;
}
function say({ projectId = "p", flowId = "f", label = "Working", ...rest }: Row): void {
  automationStudioActivityHub.publish({ activityId: "run:1", subject: { kind: "run", id: "1", projectId, ...(flowId ? { flowId } : {}) }, phase: "running", label, ...rest });
}
const told = (run: FluxNodeRun) => run.eventsAfter(0);

describe("a run's activity events", () => {
  it.each(["thought", "tool", "step", "check", "ask", "note"] as const)("maps a %s row to an activity of that kind", (kind) => {
    const run = start();
    say({ detail: { kind, title: "Did a thing", text: "Because.", status: "succeeded", ref: "node 1" } });
    const activity = told(run).find((event) => event.type === "activity");
    expect(activity).toMatchObject({ type: "activity", kind, title: "Did a thing", detail: "Because.", status: "succeeded", ref: "node_1", flowId: "f" });
    expect(FLUXNODE_ACTIVITY_KINDS).toContain(kind);
    expect(parseFluxNodeRunEvent(activity).ok).toBe(true);
  });

  it("maps a recovered step to recovery, a project card note to project, and a status-only row to status once", () => {
    const run = start();
    say({ detail: { kind: "step", title: "Retried", status: "succeeded", recovery: { kind: "handler", outcome: "succeeded", subject: "popup" } } });
    say({ detail: { kind: "note", title: "Plan", project: { kind: "plan", parts: [], subflows: [] } } });
    say({ label: "Waiting for the page" });
    say({ label: "Waiting for the page" });
    expect(told(run).filter((event) => event.type === "activity").map((event) => (event as { kind: string }).kind)).toEqual(["recovery", "project", "status"]);
  });

  it("still tells a step event for a step or tool row, and strips control characters", () => {
    const run = start();
    say({ detail: { kind: "tool", title: "Open\u0007 page", status: "started", ref: "open_page" } });
    expect(told(run).map((event) => event.type)).toEqual(["activity", "step"]);
    expect(told(run)[1]).toMatchObject({ type: "step", stepId: "open_page", label: "Open  page", state: "started" });
  });

  it("tells offline rows as offline events only, in order between live steps", () => {
    const run = start();
    say({ detail: { kind: "step", title: "Click", status: "started" } });
    say({ detail: { kind: "offline", title: "Testing offline", offline: { phase: "started", scope: "after_draft" } } });
    say({ detail: { kind: "offline", title: "Offline done", offline: { phase: "ended", scope: "after_draft", outcome: { passed: 2, failed: 1, notCovered: 0, verdict: "One failed" } } } });
    say({ detail: { kind: "offline", title: "Not run", offline: { phase: "ended", scope: "tool", note: "Nothing to run on." } } });
    say({ detail: { kind: "step", title: "Click", status: "succeeded" } });
    const events = told(run);
    expect(events.map((event) => event.type)).toEqual(["activity", "step", "offline", "offline", "offline", "activity", "step"]);
    expect(events.map((event) => event.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(events[2]).toMatchObject({ phase: "started", scope: "after_draft" });
    expect(events[3]).toMatchObject({ phase: "ended", outcome: { passed: 2, failed: 1, notCovered: 0, verdict: "One failed" } });
    expect(events[4]).toMatchObject({ scope: "tool", note: "Nothing to run on." });
    for (const event of events) expect(parseFluxNodeRunEvent(event).ok).toBe(true);
  });

  it("keeps an offline row with no phase as a plain note", () => {
    const run = start();
    say({ detail: { kind: "offline", title: "Offline", offline: {} } });
    expect(told(run)).toMatchObject([{ type: "activity", kind: "note", title: "Offline" }]);
  });

  it("tells nothing from another project or another Flow", () => {
    const run = start();
    say({ projectId: "other", detail: { kind: "step", title: "Elsewhere", status: "started" } });
    say({ flowId: "g", detail: { kind: "offline", title: "Other flow", offline: { phase: "started", scope: "tool" } } });
    say({ projectId: "other", label: "Other status" });
    say({ flowId: "", detail: { kind: "note", title: "No flow" } });
    expect(told(run)).toEqual([]);
  });

  it("stops telling once the stop function is called", () => {
    const run = start();
    stops.pop()!();
    say({ detail: { kind: "note", title: "Late" } });
    expect(told(run)).toEqual([]);
  });
});
