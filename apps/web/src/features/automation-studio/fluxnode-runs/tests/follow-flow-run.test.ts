// Following a run to its end, and what a person sees of it: its moments that need them, its live or offline state
// and how it ended.

import { describe, expect, it, vi } from "vitest";
import { followFlowRun, RUN_STARTING_STATE, runEndingLine, runLiveStateAfter } from "..";
import { fakeFluxNodeClient } from "./fake-fluxnode-client";

describe("following a run", () => {
  it("passes every event on in order and resolves with the run's result", async () => {
    const client = fakeFluxNodeClient({ events: [{ type: "step", flowId: "f", stepId: "s1", label: "Open the page", state: "started" }, { type: "cost", cost: { calls: 1, tokens: 1, usd: 0.01 }, budgetUsd: 5 }] });
    const seen: string[] = [];
    const result = await followFlowRun(client, "run-1", { onEvent: (event) => seen.push(event.type) });
    expect(seen).toEqual(["step", "cost", "ended"]);
    expect(result).toMatchObject({ runId: "run-1", status: "achieved", path: "explored" });
  });

  it("answers a moment that needs the person with what they chose", async () => {
    const client = fakeFluxNodeClient({ events: [{ type: "person_needed", eventId: "e1", need: "sign_in", reason: "Sign in, then press Done." }] });
    const askPerson = vi.fn(async () => "declined" as const);
    await followFlowRun(client, "run-1", { askPerson });
    expect(askPerson).toHaveBeenCalledWith(expect.objectContaining({ eventId: "e1", reason: "Sign in, then press Done." }));
    expect(client.answers).toEqual([{ runId: "run-1", answer: { type: "person_answer", eventId: "e1", outcome: "declined" } }]);
  });

  it("answers nothing when no one is there to ask, and the run ends waiting for the person on its own", async () => {
    const client = fakeFluxNodeClient({ events: [{ type: "person_needed", eventId: "e1", need: "confirm", reason: "Allow?" }], result: { status: "waiting_for_person", waitingFor: "Allow?", resumeHandle: "h".repeat(20) } });
    const result = await followFlowRun(client, "run-1");
    expect(client.answers).toEqual([]);
    expect(result.status).toBe("waiting_for_person");
  });

  it("says so in words when the stream closes before the run ended", async () => {
    const client = { follow: async function* () { /* closes at once */ } } as any;
    await expect(followFlowRun(client, "run-1")).rejects.toThrow("The run's progress stopped before it ended.");
  });
});

describe("whether a run works live or offline", () => {
  const offline = (phase: "started" | "ended", note?: string) => ({ type: "offline", runId: "r", seq: 1, at: 1, phase, scope: "after_draft", ...(note ? { note } : {}) }) as any;
  const activity = (detail?: string) => ({ type: "activity", runId: "r", seq: 1, at: 1, kind: "action", title: "Pressing Add to cart", ...(detail ? { detail } : {}) }) as any;

  it("starts live", () => {
    expect(RUN_STARTING_STATE).toEqual({ mode: "live", label: "Live" });
  });

  it("is offline from an offline pass starting until it ends, with the pass's own note when it has one", () => {
    const during = runLiveStateAfter(RUN_STARTING_STATE, offline("started"));
    expect(during).toEqual({ mode: "offline", label: "Offline", detail: "Checking the saved steps against earlier recordings." });
    expect(runLiveStateAfter(during, offline("started", "Trying the repair on 3 recordings."))).toMatchObject({ mode: "offline", detail: "Trying the repair on 3 recordings." });
    expect(runLiveStateAfter(during, offline("ended", "All recordings passed."))).toEqual({ mode: "live", label: "Live", detail: "All recordings passed." });
    expect(runLiveStateAfter(during, offline("ended"))).toEqual({ mode: "live", label: "Live" });
  });

  it("shows what the run is doing while live, and does not leave offline for an activity", () => {
    expect(runLiveStateAfter(RUN_STARTING_STATE, activity())).toEqual({ mode: "live", label: "Live", detail: "Pressing Add to cart" });
    expect(runLiveStateAfter(RUN_STARTING_STATE, activity("Pressing the second button"))).toMatchObject({ detail: "Pressing the second button" });
    const during = runLiveStateAfter(RUN_STARTING_STATE, offline("started"));
    expect(runLiveStateAfter(during, activity())).toBe(during);
  });

  it("ignores events that say nothing about it", () => {
    expect(runLiveStateAfter(RUN_STARTING_STATE, { type: "cost", runId: "r", seq: 1, at: 1, cost: { calls: 0, tokens: 0, usd: 0 }, budgetUsd: 5 } as any)).toBe(RUN_STARTING_STATE);
  });
});

describe("how a run ended, in one plain line", () => {
  it("names each of the four endings, and none is a failure", () => {
    expect(runEndingLine({ status: "achieved" })).toContain("I got what you asked for");
    expect(runEndingLine({ status: "budget_out" })).toContain("The budget for this ran out");
    expect(runEndingLine({ status: "stopped" })).toContain("Stopped, as you asked");
    expect(runEndingLine({ status: "waiting_for_person" })).toContain("This needs you before it can go on");
  });

  it("uses what a waiting run says it waits for, and says a setup step as one", () => {
    expect(runEndingLine({ status: "waiting_for_person", waitingFor: "Sign in, then press Done." })).toBe("Sign in, then press Done.");
    expect(runEndingLine({ status: "waiting_for_person", waitingReason: "setup" })).toBe("Something needs setting up before I can start.");
    expect(runEndingLine({ status: "waiting_for_person", waitingReason: "client", waitingFor: "Connect a Kiosk client, then carry this on." })).toBe("Connect a Kiosk client, then carry this on. What I found so far is kept.");
    expect(runEndingLine({ status: "waiting_for_person", waitingReason: "client" })).toBe("Connect the client this runs in, then carry this on. What I found so far is kept.");
  });
});
