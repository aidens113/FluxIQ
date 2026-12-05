// @fluxiq-test-group real-sql
// A FluxNode run with no client to act through (t1138), on the made-up kiosk and its test client over Core's own client
// gateway (`framework/tests/kiosk-fluxnode-lane.ts`). It waits for the person to connect one: one plain wait, with the
// environment's own words, a resume handle, everything it found, and no model call while none is connected. Every
// request the scripted model is sent is counted (`asked`), so a 0 is a measured one.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../../../core/index.ts";
import { KIOSK_OWNER, kioskAction, kioskComplete, kioskLane, kioskSpec, shownId, type KioskDecision, type KioskLane } from "../../../../../../tests/kiosk-fluxnode-lane.ts";
import { TICKET_TRANSITIONS, ticketScreens } from "../../../../../../tests/kiosk-ticket-screens.ts";
import { kioskClientPresence } from "./kiosk-client.ts";

vi.setConfig({ testTimeout: 300_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const NO_DATA: JsonObject = { kind: "tool_call", callId: "declare", toolId: "core.set_result_processing", input: { process: null, why: "The task buys a ticket and asks for no data." } };
const open = (callId = "open-ferry"): KioskDecision => (request) => kioskAction(callId, "tap", { target: shownId(request, "Night ferry") });
const pay = (callId = "pay"): KioskDecision => (request) => kioskAction(callId, "pay", { target: shownId(request, "Pay"), amount: 18 }, ["move_money"]);
const done = (callId = "done"): KioskDecision => (request) => kioskAction(callId, "tap", { target: shownId(request, "Done") });
const BUY_FERRY: readonly KioskDecision[] = [NO_DATA, open(), pay(), done(), kioskComplete("Bought one Night ferry ticket.")];
/** Decisions a model with no client would go on making: any of them reached is a model call that should not have been made. */
const TRIES: readonly KioskDecision[] = Array.from({ length: 12 }, (_, index) => kioskAction(`try-${index}`, "tap", { target: `n${index}` }));

const CONNECT = "Connect a Ticket kiosk client, then carry this on.";
const WAITS = { status: "waiting_for_person", waitingReason: "client", waitingFor: CONNECT, resumeHandle: expect.stringMatching(/^resume\./u), attemptId: expect.stringMatching(/^attempt\./u) };

async function attemptOf(lane: KioskLane, runId: string) {
  const evidence = await lane.fluxNodes.evidence(KIOSK_OWNER, runId);
  if (!evidence.ok) throw new Error(JSON.stringify(evidence.refusal));
  const attempt = evidence.value.attempts.at(-1);
  if (!attempt) throw new Error("the run kept no attempt");
  return attempt;
}
/** What a run said of itself, for a failed expectation to show. */
const told = (run: Awaited<ReturnType<KioskLane["run"]>>): string => JSON.stringify({ cause: run.result.endingCause, waitingFor: run.result.waitingFor, offline: run.result.offline?.note, said: run.events.map((event) => ("label" in event ? event.label : "text" in event ? event.text : event.type)), decided: run.decided });
const acts = (lane: KioskLane) => lane.client.performed().map((act) => act.action);

describe("a FluxNode run with no client connected", () => {
  it("waits at its start with no model call, waits again when carried on too early, and goes on once one connects", async () => {
    const lane = await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    const client = kioskClientPresence(lane);
    client.leave();

    const first = await lane.run({ spec: kioskSpec() }, { script: TRIES });
    expect(first.result, told(first)).toMatchObject({ ...WAITS, cost: { calls: 0, tokens: 0, usd: 0 } });
    expect(first.asked).toHaveLength(0);
    expect(await attemptOf(lane, first.result.runId)).toMatchObject({ status: "waiting_for_person", waitingFor: "client_not_connected", liveSteps: 0, spend: { calls: 0, usd: 0 } });
    // It is a wait and no ending: the run says so in plain words and nothing of it is a failure.
    expect(JSON.stringify(first.result)).not.toMatch(/[–—]/u);
    expect(first.result.endingCode).toBeUndefined();

    const early = await lane.run({ resumeHandle: first.result.resumeHandle }, { script: TRIES });
    expect(early.result, told(early)).toMatchObject({ ...WAITS, attemptId: first.result.attemptId, cost: { calls: 0 } });
    expect(early.asked).toHaveLength(0);

    await client.comeBack();
    const last = await lane.run({ resumeHandle: early.result.resumeHandle }, { script: BUY_FERRY });
    expect(last.result, told(last)).toMatchObject({ status: "achieved", attemptId: first.result.attemptId });
    expect(acts(lane)).toEqual(["tap", "pay", "tap"]);
  });

  it("waits part way when the client goes, keeping what it did, and never takes a lasting act again", async () => {
    const lane = await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    const client = kioskClientPresence(lane);
    const first = await lane.run({ spec: kioskSpec() }, { script: [
      NO_DATA, open(), pay(),
      // The client is gone by the time this is sent: it is made, and comes back to no client connected, which ends the
      // round (`answer-first/client-wait/round-watch.ts`, t1142). It is never put to the client, nor its refusal to the model.
      (request) => {
        client.leave();
        return kioskAction("done-late", "tap", { target: shownId(request, "Done") });
      },
      ...TRIES
    ] });
    expect(first.result, told(first)).toMatchObject(WAITS);
    expect(first.decisions).toHaveLength(4);
    expect(first.asked).toHaveLength(4);
    expect(acts(lane)).toEqual(["tap", "pay"]);
    const kept = await attemptOf(lane, first.result.runId);
    // Its four calls reached the domain: the last came back to no client.
    expect(kept).toMatchObject({ status: "waiting_for_person", waitingFor: "client_not_connected", liveSteps: 4 });
    expect((kept.taskResult as { acts: unknown[] }).acts).toEqual([expect.objectContaining({ classes: ["move_money"], state: "landed" })]);

    const early = await lane.run({ resumeHandle: first.result.resumeHandle }, { script: TRIES });
    expect(early.result, told(early)).toMatchObject({ ...WAITS, attemptId: first.result.attemptId });
    expect(early.asked).toHaveLength(0);

    await client.comeBack();
    const last = await lane.run({ resumeHandle: early.result.resumeHandle }, { script: [done(), kioskComplete("Bought one Night ferry ticket.")] });
    expect(last.result, told(last)).toMatchObject({ status: "achieved", attemptId: first.result.attemptId });
    // Paid once over the whole task.
    expect(acts(lane)).toEqual(["tap", "pay", "tap"]);
  });

  it("keeps a lasting act its client went away with as one that may have landed, and never sends it again blind", async () => {
    const lane = await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    const client = kioskClientPresence(lane);
    // The client pays and is gone before its answer reaches Core.
    const receive = lane.client.receive.bind(lane.client);
    let left = false;
    lane.client.receive = async (message) => {
      const paying = !left && message.type === "server.execute_action" && (message.payload as { actionType?: string }).actionType === "kiosk.pay";
      if (!paying) return await receive(message);
      left = true;
      client.leave();
      await receive(message).catch(() => undefined);
    };
    const first = await lane.run({ spec: kioskSpec() }, { script: [NO_DATA, open(), pay(), ...TRIES] });
    expect(first.result, told(first)).toMatchObject(WAITS);
    expect(first.decisions).toHaveLength(3);
    expect(acts(lane)).toEqual(["tap", "pay"]);
    const held = ((await attemptOf(lane, first.result.runId)).taskResult as { acts: { state: string }[] }).acts;
    expect(held).toEqual([expect.objectContaining({ classes: ["move_money"] })]);
    expect(held[0]!.state).not.toBe("did_not_happen");

    await client.comeBack();
    await lane.run({ resumeHandle: first.result.resumeHandle }, { script: [
      // The target no longer shows Pay; a model that tries all the same is refused by the act's own record, unsent.
      { kind: "tool_call", callId: "pay-again", toolId: "core.run_node", input: { node: "kiosk.pay", parameters: { target: "n1", amount: 18 }, consequences: ["move_money"] } },
      done(), kioskComplete("Bought one Night ferry ticket.")
    ] });
    expect(acts(lane).filter((act) => act === "pay")).toHaveLength(1);
  });

  it("replays a saved Flow with no client by waiting, and runs it with no exploration once one connects", async () => {
    const lane = await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    await lane.run({ spec: kioskSpec() }, { script: BUY_FERRY });
    await lane.run({ name: "kiosk.night-ferry" });
    const performed = acts(lane).length;
    const client = kioskClientPresence(lane);
    client.leave();

    const away = await lane.run({ name: "kiosk.night-ferry" }, { script: TRIES });
    expect(away.result, told(away)).toMatchObject({ ...WAITS, cost: { calls: 0 } });
    expect(away.asked).toHaveLength(0);
    expect(acts(lane)).toHaveLength(performed);

    await client.comeBack();
    const back = await lane.run({ resumeHandle: away.result.resumeHandle }, { script: TRIES });
    expect(back.result, told(back)).toMatchObject({ status: "achieved", path: "replayed", attemptId: away.result.attemptId, cost: { calls: 0 } });
    expect(back.asked).toHaveLength(0);
    expect(acts(lane).slice(performed)).toEqual(["tap", "pay", "tap"]);

    // The Flow the task keeps was never held to have failed: the next run replays it on its record, with no call.
    const next = await lane.run({ name: "kiosk.night-ferry" }, { script: TRIES });
    expect(next.result, told(next)).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0 } });
    expect(next.asked).toHaveLength(0);
  });

  it("waits part way through a replay its client left, presses nothing twice, and holds it against no Flow", async () => {
    const lane = await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
    await lane.run({ spec: kioskSpec() }, { script: BUY_FERRY });
    await lane.run({ name: "kiosk.night-ferry" });
    const performed = acts(lane).length;
    const client = kioskClientPresence(lane);
    // The client goes as Core hears it has paid: the step after it meets none.
    let left = false;
    lane.fluxiq.programs.clientGateway.onEvent((event) => {
      if (event.type !== "client.action_result" || left || acts(lane).length !== performed + 2) return;
      left = true;
      client.leave();
    });

    const away = await lane.run({ name: "kiosk.night-ferry" }, { script: TRIES });
    expect(left).toBe(true);
    expect(away.result, told(away)).toMatchObject({ ...WAITS, cost: { calls: 0 } });
    expect(away.asked).toHaveLength(0);

    await client.comeBack();
    const back = await lane.run({ resumeHandle: away.result.resumeHandle }, { script: [done("done-after"), kioskComplete("Bought one Night ferry ticket.")] });
    expect(back.result, told(back)).toMatchObject({ status: "achieved", attemptId: away.result.attemptId });
    expect(acts(lane).slice(performed)).toEqual(["tap", "pay", "tap"]);

    const next = await lane.run({ name: "kiosk.night-ferry" }, { script: TRIES });
    expect(next.result, told(next)).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0 } });
  });
});
