// @fluxiq-test-group real-sql
// The recording of an attempt that waited and was carried on (t1138), on the made-up kiosk and its test client over Core's
// own client gateway: one recording, its segments joined, which the offline engine runs the resumed attempt's Flow against
// and a later run counts as one whole. A part nobody carried on is never counted as a whole way. Every request the scripted
// model is sent is counted (`asked`), so no repair call is a measured zero.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestEnvironmentClient } from "../../../../../../../../../client-gateway-websocket/src/index.ts";
import type { JsonObject } from "../../../../../../../core/index.ts";
import { automationStudioFlowRecordingsOf } from "../../../../flow-recordings/index.ts";
import { kioskAction, kioskComplete, kioskLane, kioskSpec, shownId, type KioskDecision, type KioskLane, type KioskRun } from "../../../../../../tests/kiosk-fluxnode-lane.ts";
import { kioskEnvironment } from "../../../../../../environments/tests/made-up-environment.ts";
import { TICKET_TRANSITIONS, ticketScreens } from "../../../../../../tests/kiosk-ticket-screens.ts";
import { kioskClientPresence } from "./kiosk-client.ts";

vi.setConfig({ testTimeout: 300_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const WORLD = { screens: ticketScreens(), on: TICKET_TRANSITIONS };
const NO_DATA: JsonObject = { kind: "tool_call", callId: "declare", toolId: "core.set_result_processing", input: { process: null, why: "The task buys a ticket and asks for no data." } };
const open = (run = "1"): KioskDecision => (request) => kioskAction(`open-ferry-${run}`, "tap", { target: shownId(request, "Night ferry") });
const pay = (run = "1"): KioskDecision => (request) => kioskAction(`pay-${run}`, "pay", { target: shownId(request, "Pay"), amount: 18 }, ["move_money"]);
const done = (run = "1"): KioskDecision => (request) => kioskAction(`done-${run}`, "tap", { target: shownId(request, "Done") });
const BOUGHT = kioskComplete("Bought one Night ferry ticket.");
const BUY_FERRY: readonly KioskDecision[] = [NO_DATA, open(), pay(), done(), BOUGHT];
const EXPLORE = { name: "kiosk.night-ferry", options: { mode: "explore" } };
const AGAIN: readonly KioskDecision[] = [NO_DATA, open("2"), pay("2"), done("2"), BOUGHT];
/** Decisions a model with no client would go on making: any of them reached is a model call that should not have been made. */
const TRIES: readonly KioskDecision[] = Array.from({ length: 12 }, (_, index) => kioskAction(`try-${index}`, "tap", { target: `n${index}` }));
const WAITS = { status: "waiting_for_person", waitingReason: "client" };

/** The recordings kept for the Flow `run` ran: how much of its attempt each holds, whose it is, and how many commands it sent. */
async function recordingsOf(lane: KioskLane, run: KioskRun) {
  const kept = await automationStudioFlowRecordingsOf(lane.fluxiq.programs.automationStudio).list(run.result.projectId!, run.result.flowId!);
  return kept.map((each) => ({ way: each.way, attemptId: each.attemptId, sent: each.operations.length }));
}

/** What a run said of itself, for a failed expectation to show. */
const told = (run: KioskRun): string => JSON.stringify({ cause: run.result.endingCause, waitingFor: run.result.waitingFor, offline: run.result.offline, decided: run.decided, offlineSaid: run.events.filter((event) => event.type === "offline") });
/** No request of the run was a repair turn: none was told what the offline engine found. */
const repairs = (run: KioskRun) => run.asked.filter((request) => JSON.stringify(request.context).includes("\"offlineCheck\"")).length;

/** A run whose client goes after it paid, waiting to be carried on. */
async function paidThenLeft(lane: KioskLane, leave: () => void): Promise<KioskRun> {
  const run = await lane.run({ spec: kioskSpec() }, { script: [NO_DATA, open(), pay(), (request) => {
    leave();
    return kioskAction("done-late", "tap", { target: shownId(request, "Done") });
  }, ...TRIES] });
  expect(run.result, told(run)).toMatchObject(WAITS);
  return run;
}

describe("the recording of an attempt carried on after it waited", () => {
  it("is one, whole once the attempt reached its result, and the Flow passes on it and on a later run's", async () => {
    const lane = await kioskLane(cleanups, WORLD);
    const client = kioskClientPresence(lane);
    const first = await paidThenLeft(lane, client.leave);
    const { attemptId } = first.result;
    expect(await recordingsOf(lane, first)).toEqual([{ way: "part", attemptId, sent: 2 }]);

    await client.comeBack();
    const last = await lane.run({ resumeHandle: first.result.resumeHandle }, { script: [done(), BOUGHT] });
    expect(last.result, told(last)).toMatchObject({ status: "achieved", attemptId, offline: { ran: true, verdict: "passed", passed: 1, failed: 0, notCovered: 0 } });
    // Measured: the two decisions that finished the task and the judge; the engine asked for no repair.
    expect(last.decisions).toHaveLength(2);
    expect(repairs(last)).toBe(0);
    expect(last.asked).toHaveLength(last.decisions.length + last.judgeCalls.length);
    expect(await recordingsOf(lane, last)).toEqual([{ way: "whole", attemptId, sent: 3 }]);

    const second = await lane.run(EXPLORE, { script: AGAIN });
    expect(second.result, told(second)).toMatchObject({ status: "achieved", offline: { ran: true, verdict: "passed", passed: 2, failed: 0, notCovered: 0 } });
    expect(repairs(second)).toBe(0);
    expect((await recordingsOf(lane, second)).map((each) => each.way)).toEqual(["whole", "whole"]);
  });

  it("goes on across a Core restart between its segments, from what is stored", async () => {
    const before = await kioskLane(cleanups, WORLD);
    const first = await paidThenLeft(before, kioskClientPresence(before).leave);
    const { attemptId } = first.result;
    await before.fluxiq.close();

    const lane = await kioskLane(cleanups, { ...WORLD, after: before });
    expect(await recordingsOf(lane, first)).toEqual([{ way: "part", attemptId, sent: 2 }]);
    const last = await lane.run({ resumeHandle: first.result.resumeHandle }, { script: [done(), BOUGHT] });
    expect(last.result, told(last)).toMatchObject({ status: "achieved", attemptId, offline: { ran: true, verdict: "passed", passed: 1, failed: 0, notCovered: 0 } });
    expect(repairs(last)).toBe(0);
    expect(await recordingsOf(lane, last)).toEqual([{ way: "whole", attemptId, sent: 3 }]);
  });

  it("finds its targets where the client came back showing them in another layout", async () => {
    const lane = await kioskLane(cleanups, WORLD);
    const client = kioskClientPresence(lane);
    // It left standing on one screen and came back standing on another: what it shows as it goes on is in no answer before the wait.
    const first = await lane.run({ spec: kioskSpec() }, { script: [NO_DATA, open(), (request) => {
      client.leave();
      return kioskAction("pay-late", "pay", { target: shownId(request, "Pay"), amount: 18 }, ["move_money"]);
    }, ...TRIES] });
    expect(first.result, told(first)).toMatchObject(WAITS);
    const moved = createTestEnvironmentClient(kioskEnvironment, { ...WORLD, clientId: "kiosk.test-client", start: "checkout-moved" });
    await kioskClientPresence({ ...lane, client: moved }).comeBack();
    const last = await lane.run({ resumeHandle: first.result.resumeHandle }, { script: [pay(), done(), BOUGHT] });
    expect(last.result, told(last)).toMatchObject({ status: "achieved", offline: { ran: true, verdict: "passed", passed: 1, failed: 0, notCovered: 0 } });
    expect(repairs(last)).toBe(0);
    expect((await recordingsOf(lane, last)).map((each) => [each.way, each.sent])).toEqual([["whole", 3]]);
  });

  it("is nothing while the attempt waits at its start, and begins when it does", async () => {
    const lane = await kioskLane(cleanups, WORLD);
    const client = kioskClientPresence(lane);
    client.leave();
    const first = await lane.run({ spec: kioskSpec() }, { script: TRIES });
    expect(first.result, told(first)).toMatchObject(WAITS);
    expect(await recordingsOf(lane, first)).toEqual([]);
    const early = await lane.run({ resumeHandle: first.result.resumeHandle }, { script: TRIES });
    expect(await recordingsOf(lane, early)).toEqual([]);
    await client.comeBack();
    const last = await lane.run({ resumeHandle: early.result.resumeHandle }, { script: BUY_FERRY });
    expect(last.result, told(last)).toMatchObject({ status: "achieved", offline: { ran: true, verdict: "passed", passed: 1 } });
    expect(await recordingsOf(lane, last)).toEqual([{ way: "whole", attemptId: first.result.attemptId, sent: 3 }]);
  });

  it("is one for a saved Flow's run its client left part way, and the Flow passes on it", async () => {
    const lane = await kioskLane(cleanups, WORLD);
    await lane.run({ spec: kioskSpec() }, { script: BUY_FERRY });
    await lane.run({ name: "kiosk.night-ferry" });
    const performed = lane.client.performed().length;
    const client = kioskClientPresence(lane);
    let left = false;
    lane.fluxiq.programs.clientGateway.onEvent((event) => {
      if (event.type !== "client.action_result" || left || lane.client.performed().length !== performed + 2) return;
      left = true;
      client.leave();
    });
    const away = await lane.run({ name: "kiosk.night-ferry" }, { script: TRIES });
    expect(away.result, told(away)).toMatchObject(WAITS);
    const { attemptId } = away.result;
    expect((await recordingsOf(lane, away)).slice(1)).toEqual([{ way: "part", attemptId, sent: 2 }]);

    await client.comeBack();
    const back = await lane.run({ resumeHandle: away.result.resumeHandle }, { script: [done("after"), BOUGHT] });
    expect(back.result, told(back)).toMatchObject({ status: "achieved", attemptId, offline: { ran: true, verdict: "passed", passed: 2, failed: 0, notCovered: 0 } });
    expect(repairs(back)).toBe(0);
    expect((await recordingsOf(lane, back)).slice(1)).toEqual([{ way: "whole", attemptId, sent: 3 }]);
  });

  it("is kept for what it is where an act went out and its answer never came, and the Flow is not repaired to fit it", async () => {
    const lane = await kioskLane(cleanups, WORLD);
    const client = kioskClientPresence(lane);
    const receive = lane.client.receive.bind(lane.client);
    let left = false;
    lane.client.receive = async (message) => {
      const paying = !left && message.type === "server.execute_action" && (message.payload as { actionType?: string }).actionType === "kiosk.pay";
      if (!paying) return await receive(message);
      left = true;
      client.leave();
      // It still pays, and says so to nobody.
      await lane.client.attach({ send: async () => undefined });
      await receive(message);
    };
    const first = await lane.run({ spec: kioskSpec() }, { script: [NO_DATA, open(), pay(), ...TRIES] });
    expect(first.result, told(first)).toMatchObject(WAITS);
    await client.comeBack();
    const last = await lane.run({ resumeHandle: first.result.resumeHandle }, { script: [done(), BOUGHT] });
    expect(repairs(last), told(last)).toBe(0);
    expect((await recordingsOf(lane, last)).map((each) => each.way)).toEqual(["cut"]);
  });
});

describe("a recording of an attempt that ran out of budget and was never carried on", () => {
  it("is not counted as a whole way by a fresh run, which is asked for no repair", async () => {
    const lane = await kioskLane(cleanups, WORLD);
    // Its last decisions are kept for finishing (`runtime/llm/loop-budget.ts`), so this buys one act and what never finishes it.
    const first = await lane.run({ spec: kioskSpec(), options: { judge: "off", budgetUsd: 0.0055 } }, { script: [NO_DATA, open(), ...TRIES] });
    expect(first.result, told(first)).toMatchObject({ status: "budget_out" });
    const left = await recordingsOf(lane, first);
    expect(left, told(first)).toEqual([{ way: "part", attemptId: first.result.attemptId, sent: expect.any(Number) }]);

    // It goes the rest of the way from the screen it stands on; its Flow is that way, which the part left behind holds none of.
    const fresh = await lane.run({ ...EXPLORE, options: { mode: "explore", budgetUsd: 1 } }, { script: [NO_DATA, pay("2"), done("2"), BOUGHT] });
    expect(fresh.result, told(fresh)).toMatchObject({ status: "achieved", offline: { ran: true, verdict: "passed", passed: 1, failed: 0, notCovered: 1 } });
    expect(repairs(fresh)).toBe(0);
    expect((await recordingsOf(lane, fresh)).map((each) => each.way)).toEqual(["part", "whole"]);
  });
});

describe("the recording of an attempt whose budget ran out before anything went to its client", () => {
  it("begins with the segment that sends, is whole once carried on to its result, and the Flow passes on it", async () => {
    const lane = await kioskLane(cleanups, WORLD);
    // A quarter of a cent: the declaration is paid for, and the next decision is past what is left for finishing.
    const first = await lane.run({ spec: kioskSpec(), options: { budgetUsd: 0.0025 } }, { script: [NO_DATA, open(), ...TRIES] });
    expect(first.result, told(first)).toMatchObject({ status: "budget_out" });
    expect(await recordingsOf(lane, first)).toEqual([]);

    const last = await lane.run({ resumeHandle: first.result.resumeHandle, addBudgetUsd: 1 }, { script: [open(), pay(), done(), BOUGHT] });
    expect(last.result, told(last)).toMatchObject({ status: "achieved", attemptId: first.result.attemptId, offline: { ran: true, verdict: "passed", passed: 1, failed: 0, notCovered: 0 } });
    expect(repairs(last)).toBe(0);
    expect(await recordingsOf(lane, last)).toEqual([{ way: "whole", attemptId: first.result.attemptId, sent: 3 }]);
  });
});
