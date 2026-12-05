// @fluxiq-test-group real-sql
// A client that leaves and comes back mid-run is one client (t1142), through the real gateway listener, the real
// `createEnvironmentClient` and `fluxiq.run` with a scripted model (`./reconnecting-kiosk-lane.ts`). The client leaves in
// each place a run can meet: before its first act, between two acts, during a read, and during a lasting act whose answer
// is lost. Each exploration reaches its result, its recording runs in the offline engine, and three later runs replay the
// saved Flow with no model call, one of them while the client leaves and comes back.
import { defineFluxNode } from "@fluxiq/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClientGatewayTraceMemoryStore, type ClientGatewayTraceEvent } from "../../../../client-gateway/index.ts";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioLlmTaskRequest } from "../../../../runtime/llm/index.ts";
import { AutomationStudioFlowRecordingTraces, automationStudioFlowRecordingsOf } from "../../../automation-service/service/flow-recordings/index.ts";
import { kioskAction, kioskComplete, shownId, type KioskDecision } from "../../../tests/kiosk-fluxnode-lane.ts";
import { TICKET_TRANSITIONS, ticketScreens } from "../../../tests/kiosk-ticket-screens.ts";
import { kioskEnvironment } from "../../tests/made-up-environment.ts";
import { reconnectingKioskLane, type ReconnectingKioskLane } from "./reconnecting-kiosk-lane.ts";

vi.setConfig({ testTimeout: 600_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const NO_DATA: JsonObject = { kind: "tool_call", callId: "declare", toolId: "core.set_result_processing", input: { process: null, why: "The task buys a ticket and asks for no data." } };
const TICKETS = [{ text: "Harbour tour" }, { text: "Night ferry" }, { text: "Island day pass" }];
const WORLD = { screens: ticketScreens(), on: [...TICKET_TRANSITIONS, { action: "read", data: TICKETS }] };
const node = () => defineFluxNode({ name: "kiosk.night-ferry", runtime: kioskEnvironment.runtime, goal: "Read the tickets, buy one Night ferry ticket, then press Done to go back to the ticket list.", start: "ticket list", scope: { acts: ["money"] } });
const BUDGET = { overrides: { budgetUsd: 0.05 } };
const ACTS = ["read", "tap", "pay", "tap"];

type Act = "read" | "open" | "pay" | "done";
/** One exploration's acts, with what happens to the client as the model decides one of them. */
function buying(happens: Partial<Record<Act, () => void>>): KioskDecision[] {
  const deciding = (act: Act, decision: (request: AutomationStudioLlmTaskRequest) => JsonObject): KioskDecision => (request) => {
    happens[act]?.();
    return decision(request);
  };
  return [
    NO_DATA,
    deciding("read", () => kioskAction("read", "read", {})),
    deciding("open", (request) => kioskAction("open-ferry", "tap", { target: shownId(request, "Night ferry") })),
    deciding("pay", (request) => kioskAction("pay", "pay", { target: shownId(request, "Pay"), amount: 18 }, ["move_money"])),
    deciding("done", (request) => kioskAction("done", "tap", { target: shownId(request, "Done") })),
    kioskComplete("Bought one Night ferry ticket and went back to the ticket list.")
  ];
}

/** The events of the run's one recording. */
async function recordingOf(lane: ReconnectingKioskLane, result: { projectId?: string | undefined; flowId?: string | undefined }): Promise<readonly ClientGatewayTraceEvent[]> {
  const recordings = await automationStudioFlowRecordingsOf(lane.fluxiq.programs.automationStudio).list(result.projectId!, result.flowId!);
  expect(recordings).toHaveLength(1);
  const copied = await AutomationStudioFlowRecordingTraces.traceOf(recordings[0]!, { asTraceId: recordings[0]!.recordingId, into: new ClientGatewayTraceMemoryStore() });
  if (!copied) throw new Error("the recording carries no trace");
  return copied.store.readEventRange(copied.traceId, 1, Number.MAX_SAFE_INTEGER);
}
const sentOn = (events: readonly ClientGatewayTraceEvent[]): (string | undefined)[] => asked(events, "server.execute_action").map((event) => event.session);
const asked = (events: readonly ClientGatewayTraceEvent[], type: string): ClientGatewayTraceEvent[] => events.filter((event) => event.kind === "outbound" && event.messageType === type);

/** Explores while `happens` to the client, and what the run left. */
async function explored(lane: ReconnectingKioskLane, happens: Partial<Record<Act, () => void>>) {
  const model = lane.arm(buying(happens));
  const run = await lane.sdk.run(node(), {}, BUDGET);
  const result = await lane.resultOf(run.runId);
  expect(result).toMatchObject({ status: "achieved", path: "explored", offline: { ran: true, verdict: "passed", passed: 1, failed: 0, notCovered: 0 } });
  // Each act was done once, whatever became of its answer, and the model was asked once for each.
  expect(lane.performed.map((act) => act.action)).toEqual(ACTS);
  expect(model.decided()).toHaveLength(6);
  return { result, events: await recordingOf(lane, result) };
}

/** Three later runs of the saved Flow, the second with the client leaving after its first act and coming back. */
async function replaysThrice(lane: ReconnectingKioskLane): Promise<void> {
  for (const attempt of [1, 2, 3]) {
    const from = lane.performed.length;
    const sessions = lane.readySessions();
    const model = lane.arm();
    if (attempt === 2) lane.leaveAfterNextAnswer();
    const run = await lane.sdk.run(node(), {}, { overrides: { ...BUDGET.overrides, judge: "off" } });
    const result = await lane.resultOf(run.runId);
    expect(result).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0, tokens: 0, usd: 0 } });
    expect(model.asked()).toEqual([]);
    expect(lane.performed.slice(from).map((act) => act.action)).toEqual(ACTS);
    expect(lane.readySessions() - sessions).toBe(attempt === 2 ? 1 : 0);
  }
}

describe("a client that leaves and comes back while a run explores", () => {
  it("before the run's first act", async () => {
    const lane = await reconnectingKioskLane(cleanups, WORLD);
    const { events } = await explored(lane, { read: () => lane.leave() });
    expect(lane.readySessions()).toBe(2);
    // The recording began where the client came back: nothing was sent before.
    expect(new Set(sentOn(events))).toEqual(new Set(["session-1"]));
    await replaysThrice(lane);
  });

  it("between two acts", async () => {
    const lane = await reconnectingKioskLane(cleanups, WORLD);
    const { events } = await explored(lane, { pay: () => lane.leave() });
    expect(sentOn(events)).toEqual(["session-1", "session-1", "session-2", "session-2"]);
    await replaysThrice(lane);
  });

  it("during a read whose answer is lost", async () => {
    const lane = await reconnectingKioskLane(cleanups, WORLD);
    const { events } = await explored(lane, { read: () => lane.loseNextAnswerThenLeave() });
    expect(new Set(sentOn(events).slice(1))).toEqual(new Set(["session-2"]));
    await replaysThrice(lane);
  });

  it("during a lasting act whose answer is lost, which is never made twice", async () => {
    const lane = await reconnectingKioskLane(cleanups, WORLD);
    const { result, events } = await explored(lane, { pay: () => lane.loseNextAnswerThenLeave() });
    expect(sentOn(events)).toEqual(["session-1", "session-1", "session-1", "session-2"]);
    // The client it came back as was asked what became of it, and said it was done.
    expect(asked(events, "server.reconcile_command").map((event) => event.session)).toEqual(["session-2"]);
    expect(result.outputs).toEqual({ records: TICKETS, acts: [expect.objectContaining({ classes: ["move_money"], state: "landed" })] });
    await replaysThrice(lane);
  });

  it("more than once in one run", async () => {
    const lane = await reconnectingKioskLane(cleanups, WORLD);
    const { events } = await explored(lane, { open: () => lane.leave(), done: () => lane.leave() });
    expect(sentOn(events)).toEqual(["session-1", "session-2", "session-2", "session-3"]);
    await replaysThrice(lane);
  });
});
