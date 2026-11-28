import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { automationStudioActivityHub, emitAutomationStudioActivity, runWithAutomationStudioActivity, runWithAutomationStudioActivityAgent, type AutomationStudioActivityScope } from "../../../activity/index.ts";
import { AutomationStudioActivityCommandProgress } from "../index.ts";

const BUILD: AutomationStudioActivityScope = { kind: "build", id: "build.progress", projectId: "project.progress" };
const RUN: AutomationStudioActivityScope = { kind: "run", id: "run.progress", projectId: "project.progress" };

let events: ClientGatewayActivity[] = [];
let unsubscribe: () => void = () => undefined;
beforeEach(() => {
  events = [];
  unsubscribe = automationStudioActivityHub.subscribe((event) => { if (event.subject.projectId === "project.progress") events.push(event); });
});
afterEach(() => unsubscribe());

/** Starts `scope` with a started row, as a step or an act does, and tracks `commandId` inside it. */
function sendFrom(progress: AutomationStudioActivityCommandProgress, scope: AutomationStudioActivityScope, phase: ClientGatewayActivity["phase"], label: string, commandId: string): () => void {
  return runWithAutomationStudioActivity(scope, () => {
    emitAutomationStudioActivity({ phase, label, detail: { kind: "tool", title: label, status: "started" } });
    return progress.track(commandId);
  });
}

describe("a running command's progress said on the unit of work that sent it (t1099)", () => {
  it("says a wait as a status-only event on the sending unit, never on another running at the same time", () => {
    const progress = new AutomationStudioActivityCommandProgress();
    sendFrom(progress, BUILD, "exploring", "Pressing “Search”", "command.build");
    sendFrom(progress, RUN, "running", "Running step 2 of 5: Pressing “Next page”", "command.run");
    events = [];

    expect(progress.receive({ commandId: "command.run", kind: "page_loading", reason: "navigation", seconds: 3 })).toBe(true);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ activityId: "run:run.progress", phase: "running", label: "Waiting for the destination to load", status: { kind: "page_loading", text: "Waiting for the destination to load", seconds: 3 } });
    expect(events[0]).not.toHaveProperty("detail");
  });

  it("drops a progress on a command it never tracked, or one already settled", () => {
    const progress = new AutomationStudioActivityCommandProgress();
    const forget = sendFrom(progress, BUILD, "exploring", "Pressing “Search”", "command.1");
    events = [];

    expect(progress.receive({ commandId: "command.unknown", kind: "humanness" })).toBe(false);
    forget();
    forget();
    expect(progress.receive({ commandId: "command.1", kind: "humanness" })).toBe(false);
    expect(events).toEqual([]);
  });

  it("clears the status on acting with the row the unit had started, and only after a wait it said", () => {
    const progress = new AutomationStudioActivityCommandProgress();
    sendFrom(progress, RUN, "running", "Running step 2 of 5: Pressing “Next page”", "command.1");
    events = [];

    expect(progress.receive({ commandId: "command.1", kind: "acting" })).toBe(false);
    expect(progress.receive({ commandId: "command.1", kind: "retrying", reason: "page_changed" })).toBe(true);
    expect(progress.receive({ commandId: "command.1", kind: "acting" })).toBe(true);

    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ status: { kind: "retrying", text: "the target changed before the action" } });
    expect(events[1]).toMatchObject({ phase: "running", label: "Running step 2 of 5: Pressing “Next page”" });
    expect(events[1]).not.toHaveProperty("status");
    expect(events[1]).not.toHaveProperty("detail");
  });

  it("says Core's generic words on acting when the unit had started no row", () => {
    const progress = new AutomationStudioActivityCommandProgress();
    runWithAutomationStudioActivity(BUILD, () => {
      emitAutomationStudioActivity({ phase: "thinking", label: "Deciding the next step" });
      progress.track("command.1");
    });
    events = [];
    progress.receive({ commandId: "command.1", kind: "humanness" });
    progress.receive({ commandId: "command.1", kind: "acting" });
    expect(events.map((event) => event.label)).toEqual(["Pausing like a person would", "Carrying out the action"]);
  });

  it("adds no event for a repeat of the last thing said", () => {
    const progress = new AutomationStudioActivityCommandProgress();
    sendFrom(progress, BUILD, "exploring", "Pressing “Search”", "command.1");
    events = [];
    expect(progress.receive({ commandId: "command.1", kind: "site_pace", reason: "rate_limited", seconds: 8 })).toBe(true);
    expect(progress.receive({ commandId: "command.1", kind: "site_pace", reason: "rate_limited", seconds: 8 })).toBe(false);
    expect(progress.receive({ commandId: "command.1", kind: "site_pace", reason: "loads_spaced", seconds: 8 })).toBe(true);
    expect(events).toHaveLength(2);
  });

  it("tracks nothing outside a unit of work", () => {
    const progress = new AutomationStudioActivityCommandProgress();
    progress.track("command.1")();
    expect(progress.receive({ commandId: "command.1", kind: "humanness" })).toBe(false);
    expect(events).toEqual([]);
  });

  it("names the agent the command was sent for, as the unit's other events do", () => {
    const progress = new AutomationStudioActivityCommandProgress();
    runWithAutomationStudioActivityAgent({ role: "builder", subflowName: "Sign in" }, () => sendFrom(progress, BUILD, "exploring", "Pressing “Sign in”", "command.1"));
    events = [];
    progress.receive({ commandId: "command.1", kind: "humanness" });
    expect(events[0]).toMatchObject({ agent: { role: "builder", subflowName: "Sign in" }, status: { kind: "humanness" } });
  });
});
