// @fluxiq-test-group real-sql
// The offline engine for an environment defined through `defineEnvironment` (t1114 c7), inside FluxNode runs on the
// made-up kiosk (`../../tests/made-up-environment.ts`), registered through `registerEnvironment` with its test client on
// Core's own gateway (`../../../tests/kiosk-fluxnode-lane.ts`). A ticket kiosk is none of the Lab's realistic scenarios.
//
// Provider calls are counted per stage (`stagesOf`: E an exploration decision, R a repair-turn decision, J the judge, in
// the order the model was asked). Every request the scripted model is sent is a decision or the judge, so `asked` equal
// to decisions plus judge calls is a measured zero for everything else, the engine included; the engine's own purse
// (`answer-first/offline-engine/zero-calls.ts`) also throws on any call made inside it. The engine's acts never reach
// the live client: the client performs exactly the acts the model took.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TestEnvironmentTransition } from "../../../../../../client-gateway-websocket/src/index.ts";
import type { JsonObject } from "../../../../core/index.ts";
import type { AutomationStudioLlmTaskRequest } from "../../../../runtime/llm/index.ts";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { ClientGatewayTraceMemoryStore, type ClientGatewayTraceEvent } from "../../../../client-gateway/index.ts";
import { AutomationStudioFlowRecordingTraces, automationStudioFlowRecordingsOf } from "../../../automation-service/service/flow-recordings/index.ts";
import { kioskAction, kioskComplete, kioskLane, kioskSpec, shownId, type KioskDecision, type KioskLane, type KioskRun } from "../../../tests/kiosk-fluxnode-lane.ts";
import { TICKET_TRANSITIONS, ticketScreens } from "../../../tests/kiosk-ticket-screens.ts";
import { kioskNode } from "../../tests/made-up-environment.ts";
import { environmentViewDigest } from "../../views/index.ts";

vi.setConfig({ testTimeout: 300_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

/** An action-only task declares that it asks for no data, as Core's completion check requires of every task. */
const NO_DATA: JsonObject = { kind: "tool_call", callId: "declare", toolId: "core.set_result_processing", input: { process: null, why: "The task buys a ticket and asks for no data." } };
/** One exploration's acts: open Night ferry, pay 18, press Done. Each call id names the run it was taken in. */
const buy = (run: string): KioskDecision[] => [
  (request) => kioskAction(`open-ferry-${run}`, "tap", { target: shownId(request, "Night ferry") }),
  (request) => kioskAction(`pay-${run}`, "pay", { target: shownId(request, "Pay"), amount: 18 }, ["move_money"]),
  (request) => kioskAction(`done-${run}`, "tap", { target: shownId(request, "Done") })
];
const BUY_FERRY: readonly KioskDecision[] = [NO_DATA, ...buy("1"), kioskComplete("Bought one Night ferry ticket and went back to the ticket list.")];
const REDESIGNED = "The kiosk now shows a notice before checkout, so the older recording shows screens that are gone.";

type DraftLine = { step: number; actionId: string; disposition: string; callId: string };
type Checked = { verdict: string; passed: number; failed: number; recordings: { recording: string; status: string; current?: boolean; steps: { step: number; status: string; why?: string }[] }[] };

describe("the offline engine for an environment, inside FluxNode runs", () => {
  it("runs after the draft on the exploration's recording and passes, with no call in the engine", async () => {
    const lane = await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    const first = await lane.run({ spec: kioskSpec() }, { script: BUY_FERRY });

    expect(first.result).toMatchObject({ status: "achieved", path: "explored", offline: { ran: true, verdict: "passed", passed: 1, failed: 0, notCovered: 0 } });
    expect(offlineEvents(first)).toEqual([
      { phase: "started", scope: "after_draft" },
      { phase: "ended", scope: "after_draft", outcome: { passed: 1, failed: 0, notCovered: 0, verdict: "passed" } }
    ]);
    // Measured: the exploration's five decisions and one judge call, and nothing else (the engine: 0).
    expect(stagesOf(first)).toBe("EEEEEJ");
    expect(first.asked).toHaveLength(first.decisions.length + first.judgeCalls.length);
    // The engine's run found each target in the recording's own views and acted on the recording only.
    expect(lane.client.performed().map((act) => act.screen)).toEqual(["list", "checkout", "receipt"]);
    expect((await recordingsOf(lane, first)).map((each) => each.route)).toEqual(["explore"]);
  });

  it("records the screen each act started on in the run's own recording, from what Core already held, and asks the client for nothing", async () => {
    const lane = await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    const first = await lane.run({ spec: kioskSpec() }, { script: BUY_FERRY });
    const screens = ticketScreens();

    const trace = await recordedTrace(lane, first);
    const acts: { startedOn: string | undefined; metadata: unknown }[] = [];
    let latest: string | undefined;
    for (const event of trace) {
      // The first act's screen was sent before the trace claimed the session: it is in the claim record.
      if (event.kind === "lifecycle" && event.messageType === "session.claimed" && event.payload.encoding === "json") {
        for (const held of (event.payload.value as { held?: { state?: { view?: EnvironmentView } }[] }).held ?? []) {
          if (held.state?.view !== undefined) latest = environmentViewDigest(held.state.view);
        }
      }
      if (event.kind === "inbound" && event.messageType === "client.state_update" && event.payload.encoding === "text") {
        const view = (JSON.parse(event.payload.text) as { payload?: { state?: { view?: EnvironmentView } } }).payload?.state?.view;
        if (view !== undefined) latest = environmentViewDigest(view);
      }
      if (event.kind === "outbound" && event.messageType === "server.execute_action" && event.payload.encoding === "json") {
        const payload = (event.payload.value as { payload: { actionType: string; metadata?: unknown } }).payload;
        if (payload.actionType.startsWith("kiosk.")) acts.push({ startedOn: latest, metadata: payload.metadata });
      }
    }
    // The first act began on the screen the client was showing, which only the claim record holds (each later act's screen is the
    // one the act before it answered with). No command holds a screen.
    expect(acts).toHaveLength(3);
    expect(acts[0]!.startedOn).toBe(environmentViewDigest(screens.list!));
    expect(acts.map((act) => (act.metadata as { environmentView?: unknown } | undefined)?.environmentView)).toEqual([undefined, undefined, undefined]);
    // Core sent the client no message to ask for any screen.
    expect(trace.filter((event) => event.kind === "outbound" && event.messageType === "server.capture_snapshot")).toEqual([]);
  });

  it("passes a second exploration's draft on both recordings, in two layouts, with no repair and no call in the engine", async () => {
    const lane = await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    await lane.run({ spec: kioskSpec() }, { script: BUY_FERRY });
    // The client now shows the moved layout: every control at another place with another ref.
    expect(lane.client.screen()).toBe("list-moved");

    const second = await lane.run({ name: "kiosk.night-ferry", options: { mode: "explore" } }, { script: [NO_DATA, ...buy("2"), kioskComplete("Bought one Night ferry ticket.")] });

    // The Flow holds only the steps this exploration took (the saved Flow's steps it did not run are left out of it), so it
    // finds each target by identity in the layout each recording was made in, and both recordings pass at once.
    expect(second.result).toMatchObject({ status: "achieved", path: "explored", offline: { ran: true, verdict: "passed", passed: 2, failed: 0, notCovered: 0 } });
    expect(offlineEvents(second).filter((event) => event.phase === "ended")).toEqual([
      { phase: "ended", scope: "after_draft", outcome: { passed: 2, failed: 0, notCovered: 0, verdict: "passed" } }
    ]);
    // Measured: the exploration's five decisions and the judge, and nothing else (the engine: 0).
    expect(stagesOf(second)).toBe("EEEEEJ");
    expect(second.asked).toHaveLength(second.decisions.length + second.judgeCalls.length);
    // Only the model's own acts reached the client: three per run.
    expect(lane.client.performed().map((act) => act.screen)).toEqual(["list", "checkout", "receipt", "list-moved", "checkout-moved", "receipt-moved"]);
    expect((await recordingsOf(lane, second)).map((each) => each.route)).toEqual(["explore", "explore"]);
  });

  it("deletes a recording a redesign replaced, with why kept beside the Flow, and passes on the one left", async () => {
    const lane = await kioskLane(cleanups, redesigned());
    const first = await lane.run({ spec: kioskSpec() }, { script: BUY_FERRY });
    const older = (await recordingsOf(lane, first))[0]!.recordingId;

    const told: Checked[] = [];
    const second = await lane.run({ name: "kiosk.night-ferry", options: { mode: "explore" } }, { script: [
      NO_DATA,
      (request) => kioskAction("open-ferry-2", "tap", { target: shownId(request, "Night ferry") }),
      (request) => kioskAction("continue-2", "tap", { target: shownId(request, "Continue") }),
      (request) => kioskAction("pay-2", "pay", { target: shownId(request, "Pay"), amount: 18 }, ["move_money"]),
      (request) => kioskAction("done-2", "tap", { target: shownId(request, "Done") }),
      kioskComplete("Bought one Night ferry ticket."),
      // First repair turn: drop the saved Flow's steps this exploration did not take.
      (request) => {
        told.push(offlineChecked(request));
        return { kind: "amend_draft", amendments: draftLines(request).filter((line) => line.disposition === "kept" && line.actionId.startsWith("kiosk.") && !line.callId.endsWith("-2")).map((line) => ({ step: line.step, change: "drop" })) };
      },
      kioskComplete("Bought one Night ferry ticket."),
      // Second repair turn: the older recording holds no notice step, which the kiosk now always shows, so it is replaced.
      (request) => {
        const checked = offlineChecked(request);
        told.push(checked);
        const newer = checked.recordings.find((each) => each.current)!.recording;
        return { kind: "tool_call", callId: "replace-older", toolId: "core.run_offline", input: { replace: { old: older, new: newer, why: REDESIGNED } } };
      },
      kioskComplete("Bought one Night ferry ticket, and the old recording is replaced.")
    ] });

    // The first turn fixed the current recording, and the older one still refused the notice step it never saw.
    expect(told).toHaveLength(2);
    expect(told[1]).toMatchObject({ verdict: "failed", passed: 1, failed: 1 });
    const refused = told[1]!.recordings.find((each) => each.recording === older)!;
    expect(refused).toMatchObject({ status: "failed" });
    // The step that looks for Continue found it in no screen of the older recording: a gap, on that step and no other.
    expect(refused.steps.filter((step) => step.status === "failed")).toEqual([expect.objectContaining({ why: expect.stringMatching(/holds no answer for what it sent \(missing_transition at parameters\.target\), and the run stopped there/u) })]);
    expect(refused.steps.slice(0, 2).map((step) => step.status)).toEqual(["passed", "failed"]);
    expect(second.result).toMatchObject({ status: "achieved", offline: { ran: true, verdict: "passed", passed: 1, failed: 0 } });
    // The older recording is gone, and why, and by which, is kept beside the Flow.
    const newer = told[1]!.recordings.find((each) => each.current)!.recording;
    expect((await recordingsOf(lane, second)).map((each) => each.recordingId)).toEqual([newer]);
    const notes = await automationStudioFlowRecordingsOf(lane.fluxiq.programs.automationStudio).notes(second.result.projectId!, second.result.flowId!);
    expect(notes).toEqual([{ recordingId: older, replacedBy: newer, reason: REDESIGNED, at: expect.any(Number) }]);
    // Measured: six exploration decisions and the judge, then each repair turn's two decisions (the second's core.run_offline
    // replace one of them) and the judge on its result, and nothing else (the engine: 0, over three engine runs).
    expect(stagesOf(second)).toBe("EEEEEEJRRJRRJ");
    expect(second.asked).toHaveLength(second.decisions.length + second.judgeCalls.length);
  });

  // The user, 2026-11-30: "if it just did exploration, tries offline engine runs, and cant then that IS a failure". With
  // money left and no repair that fixes the Flow, the run fails named for that check, never `budget_out`, and the attempt
  // keeps the result it got (t1182 follow-up; wave 6 ended it `budget_out`).
  it("fails named for its offline check, with money left, when no repair makes the Flow pass it", async () => {
    const lane = await kioskLane(cleanups, redesigned());
    await lane.run({ spec: kioskSpec() }, { script: BUY_FERRY });

    const told: Checked[] = [];
    const unfixed = await lane.run({ name: "kiosk.night-ferry", options: { mode: "explore" } }, { script: [
      NO_DATA,
      (request) => kioskAction("open-ferry-2", "tap", { target: shownId(request, "Night ferry") }),
      (request) => kioskAction("continue-2", "tap", { target: shownId(request, "Continue") }),
      (request) => kioskAction("pay-2", "pay", { target: shownId(request, "Pay"), amount: 18 }, ["move_money"]),
      (request) => kioskAction("done-2", "tap", { target: shownId(request, "Done") }),
      kioskComplete("Bought one Night ferry ticket."),
      // The repair turn fixes the current recording, as above; the older one still fails, and the model has no fix for it.
      (request) => {
        told.push(offlineChecked(request));
        return { kind: "amend_draft", amendments: draftLines(request).filter((line) => line.disposition === "kept" && line.actionId.startsWith("kiosk.") && !line.callId.endsWith("-2")).map((line) => ({ step: line.step, change: "drop" })) };
      },
      ...Array.from({ length: 20 }, () => kioskComplete("Bought one Night ferry ticket."))
    ] });

    expect(told).toHaveLength(1);
    expect(unfixed.result.offline).toMatchObject({ ran: true, verdict: "failed", passed: 1, failed: 1 });
    expect(unfixed.result).toMatchObject({
      status: "failed",
      endingCode: "offline_engine_failed",
      endingCause: "The Flow failed its offline check on 1 of the 2 recordings kept for it, and it could not be repaired in this run, so the run failed. The result it found is kept with it, but the Flow cannot be trusted to run on its own until it passes."
    });
    expect(unfixed.result.cost.usd).toBeLessThan(0.25);
  });

  // A failed offline proof with money left is a failed run named for that check (`../../../automation-service/service/answer-first/
  // attempt/run-attempt.ts`). Here the purse is spent before the result is confirmed (the judge's verdict is unverified), so
  // the task ends `budget_out`, the one ending a spent purse gives (user, 2026-11-03: "keep retrying until final result
  // achieved or budget out"), never `achieved`; the failed check is kept on its offline block (t1182 follow-up).
  it("ends budget_out, never achieved, when the purse is spent and its final offline proof failed (Wave 6 MDN)", async () => {
    const lane = await kioskLane(cleanups, redesigned());
    await lane.run({ spec: kioskSpec() }, { script: BUY_FERRY });

    // Explore the notice screen with a tight budget so post-draft offline proof finds the older recording failing (1 failed) and budget runs out before repair.
    const unfixed = await lane.run({ name: "kiosk.night-ferry", options: { mode: "explore", budgetUsd: 0.007 } }, { script: [
      NO_DATA,
      (request) => kioskAction("open-ferry-2", "tap", { target: shownId(request, "Night ferry") }),
      (request) => kioskAction("continue-2", "tap", { target: shownId(request, "Continue") }),
      (request) => kioskAction("pay-2", "pay", { target: shownId(request, "Pay"), amount: 18 }, ["move_money"]),
      (request) => kioskAction("done-2", "tap", { target: shownId(request, "Done") }),
      kioskComplete("Bought one Night ferry ticket.")
    ] });

    expect(unfixed.result.offline).toMatchObject({ ran: true, verdict: "failed", passed: 0, failed: 1 });
    expect(unfixed.result.status).toBe("budget_out");
    expect(unfixed.result.verdict).toEqual({ label: "unverified" });
  });

  it("answers core.run_offline with no call beyond the one that asks for it", async () => {
    const lane = await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    const run = await lane.run({ spec: kioskSpec() }, { script: [NO_DATA, ...buy("1"), { kind: "tool_call", callId: "check-offline", toolId: "core.run_offline", input: {} }, kioskComplete("Bought one Night ferry ticket.")] });

    expect(run.result).toMatchObject({ status: "achieved", offline: { ran: true, verdict: "passed", passed: 1 } });
    // The decision after the one that asked is the very next request the model was sent: the engine asked nothing between.
    const asking = run.decided.findIndex((decision) => decision.toolId === "core.run_offline");
    const at = run.asked.indexOf(run.decisions[asking]!);
    expect(run.asked[at + 1]).toBe(run.decisions[asking + 1]);
    // It was answered by the engine (the attempt's own result not yet confirmed, so the recording cannot vouch yet).
    expect(JSON.stringify(run.decisions[asking + 1]!.context)).toMatch(/"toolId":"core\.run_offline","value":\{"ok":true,"engine":"offline"/u);
    expect(offlineEvents(run).map((event) => `${event.scope}.${event.phase}`)).toEqual(["tool.started", "tool.ended", "after_draft.started", "after_draft.ended"]);
    // Measured: six decisions (the run_offline call is one of them) and the judge, and nothing else.
    expect(stagesOf(run)).toBe("EEEEEEJ");
    expect(run.asked).toHaveLength(run.decisions.length + run.judgeCalls.length);
  });

  it("replays the saved Flow later with no call, and skips the engine", async () => {
    const lane = await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    const first = await lane.run({ spec: kioskSpec() }, { script: BUY_FERRY });
    const replayed = await lane.run({ name: "kiosk.night-ferry", options: { judge: "off" } });

    expect(replayed.result).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0, tokens: 0, usd: 0 }, offline: { ran: false, note: "The offline engine had nothing to check in this run." } });
    expect(stagesOf(replayed)).toBe("");
    expect(offlineEvents(replayed)).toEqual([]);
    // A replay explored nothing, so it adds no recording.
    expect(await recordingsOf(lane, first)).toHaveLength(1);
  });
});

/** The ticket screens, in a redesign after the first visit: opening a ticket shows a notice, and Continue goes on to checkout. */
function redesigned(): { screens: ReturnType<typeof ticketScreens>; on: readonly TestEnvironmentTransition[] } {
  const notice = { settled: true, nodes: [kioskNode("r-notice-heading", { role: "heading", text: "Evening sailings", path: "screen/heading" }), kioskNode("r-continue", { role: "button", text: "Continue", handle: "continue", path: "screen/continue" }, ["tap"])] };
  return {
    screens: { ...ticketScreens(), notice },
    on: [
      ...TICKET_TRANSITIONS.filter((rule) => !(rule.from === "list-moved" && rule.action === "tap")),
      { action: "tap", from: "list-moved", target: "r-ticket-ferry-moved", to: "notice" },
      { action: "tap", from: "notice", target: "r-continue", to: "checkout-moved" }
    ]
  };
}

function offlineEvents(run: KioskRun): JsonObject[] {
  return run.events.filter((event) => event.type === "offline").map((event) => {
    const { phase, scope, outcome } = event as unknown as JsonObject;
    return { phase, scope, ...(outcome === undefined ? {} : { outcome }) } as JsonObject;
  });
}

async function recordingsOf(lane: KioskLane, run: KioskRun) {
  return await automationStudioFlowRecordingsOf(lane.fluxiq.programs.automationStudio).list(run.result.projectId!, run.result.flowId!);
}

/** The events of the one recording `run` made, in order. */
async function recordedTrace(lane: KioskLane, run: KioskRun): Promise<readonly ClientGatewayTraceEvent[]> {
  const [recording] = await recordingsOf(lane, run);
  const copied = await AutomationStudioFlowRecordingTraces.traceOf(recording!, { asTraceId: recording!.recordingId, into: new ClientGatewayTraceMemoryStore() });
  if (copied === undefined) throw new Error("the recording carries no trace");
  return await copied.store.readEventRange(copied.traceId, 1, Number.MAX_SAFE_INTEGER);
}

/** Every request the model was sent in `run`, in order: E an exploration decision, R a repair-turn decision, J the judge. */
function stagesOf(run: KioskRun): string {
  return run.asked.map((request) => (run.judgeCalls.includes(request) ? "J" : repairTurn(request) ? "R" : "E")).join("");
}

/** A request sent in a repair turn: its round is told what the offline engine found. */
function repairTurn(request: AutomationStudioLlmTaskRequest): boolean {
  return JSON.stringify(request.context).includes("\"offlineCheck\"");
}

/** The draft as the model was shown it in `request`. */
function draftLines(request: AutomationStudioLlmTaskRequest): DraftLine[] {
  const entry = objectsIn(request.context).filter((each) => each.toolId === "core.flow_draft").at(-1);
  return ((entry?.value as { steps?: DraftLine[] } | undefined)?.steps ?? []);
}

/** What the offline engine found, as the repair turn in `request` was told it. */
function offlineChecked(request: AutomationStudioLlmTaskRequest): Checked {
  const note = objectsIn(request.context).find((each) => each.offlineCheck !== undefined);
  return (note!.offlineCheck as { result: Checked }).result;
}

function objectsIn(value: unknown, into: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(value)) for (const each of value) objectsIn(each, into);
  else if (typeof value === "object" && value !== null) {
    into.push(value as Record<string, unknown>);
    for (const each of Object.values(value)) objectsIn(each, into);
  }
  return into;
}
