// @fluxiq-test-group real-sql
// A real attempt knows an environment's lasting act again (`../automation-service/service/answer-first/attempt/run-attempt.ts` gives the act record the
// binding's `actTargets`): through the FluxNode runner on the made-up kiosk, with a scripted model.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AutomationStudioAttemptActRecordData } from "../../runtime/answer-first/act-record/index.ts";
import type { AutomationStudioLlmTaskRequest } from "../../runtime/llm/index.ts";
import type { JsonObject } from "../../core/index.ts";
import { kioskAction, kioskComplete, kioskLane, kioskSpec, shownId, type KioskDecision, type KioskLane } from "./kiosk-fluxnode-lane.ts";
import { TICKET_TRANSITIONS, ticketScreens } from "./kiosk-ticket-screens.ts";
import { kioskNode } from "../environments/tests/made-up-environment.ts";
import { AutomationStudioAnswerFirstRunActStore } from "../automation-service/service/answer-first/run-acts/index.ts";
import { kioskClientPresence } from "../automation-service/service/fluxnode/tests/no-client/tests/kiosk-client.ts";

vi.setConfig({ testTimeout: 300_000 });
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const NO_DATA: JsonObject = { kind: "tool_call", callId: "declare", toolId: "core.set_result_processing", input: { process: null, why: "The task buys a ticket and asks for no data." } };
const open = (request: AutomationStudioLlmTaskRequest): JsonObject => kioskAction("open-ferry", "tap", { target: shownId(request, "Night ferry") });
const payWith = (callId: string, declared: readonly string[]): KioskDecision => (request) => kioskAction(callId, "pay", { target: shownId(request, "Pay"), amount: 18 }, declared);
/** Calls that act on nothing, until the purse is gone. */
const SPEND: readonly KioskDecision[] = Array.from({ length: 12 }, (_, index) => ({ kind: "tool_call", callId: `look-${index}`, toolId: "core.show_more", input: {} }));
/** What the store of acts held at each of its writes, newest last. */
function keptRecords(): AutomationStudioAttemptActRecordData[] {
  const kept: AutomationStudioAttemptActRecordData[] = [];
  const save = AutomationStudioAnswerFirstRunActStore.prototype.save;
  vi.spyOn(AutomationStudioAnswerFirstRunActStore.prototype, "save").mockImplementation(async function (this: AutomationStudioAnswerFirstRunActStore, projectId, flowId, data) {
    await save.call(this, projectId, flowId, data);
    kept.push(structuredClone(data));
  });
  return kept;
}
/** Runs `then` each time the client is asked for this action, in place of its own receiving where it says so. */
function whenAsked(lane: KioskLane, action: string, then: () => "answer" | "never_answer"): void {
  const receive = lane.client.receive.bind(lane.client);
  vi.spyOn(lane.client, "receive").mockImplementation(async (message) => {
    if ((message.payload as { actionType?: string } | undefined)?.actionType === `kiosk.${action}` && then() === "never_answer") return;
    await receive(message);
  });
}
const paid = (lane: KioskLane): string[] => lane.client.performed().filter(({ action }) => action === "pay").map(({ refs }) => refs.target!);
const pays = (record: AutomationStudioAttemptActRecordData | undefined): string[] => (record?.acts ?? []).filter(({ undeclared }) => !undeclared).map((act) => `${act.state} ${act.classes.join(",")}`);

/** The kiosk with another control of the same words before Pay on the moved checkout, so Pay has another id there. */
function screens(): ReturnType<typeof ticketScreens> {
  const all = ticketScreens();
  const moved = all["checkout-moved"]!;
  all["checkout-moved"] = { ...moved, nodes: [kioskNode("r-pay-help", { role: "button", text: "Pay", handle: "pay-help", path: "screen/help/pay" }, ["pay"]), ...moved.nodes] };
  return all;
}

/** An attempt that opens the checkout, pays with what the model declared, goes back, and runs out of its purse. */
async function payAndRunOut(lane: KioskLane, declared: readonly string[]): Promise<string> {
  const first = await lane.run({ spec: kioskSpec(), options: { judge: "off", mode: "explore", budgetUsd: 0.01 } }, { script: [
    NO_DATA, open, payWith("pay", declared), (request) => kioskAction("done", "tap", { target: shownId(request, "Done") }), ...SPEND
  ] });
  expect(first.result).toMatchObject({ status: "budget_out", resumeHandle: expect.any(String), outputs: { acts: [expect.objectContaining({ classes: ["move_money"], state: "landed" })] } });
  expect(paid(lane)).toEqual(["r-pay"]);
  return first.result.resumeHandle!;
}

/** The same task carried on, the model paying again by the last Pay its view shows: what it was answered. */
async function payAgain(lane: KioskLane, resumeHandle: string, declared: readonly string[]): Promise<string> {
  let told = "";
  await lane.run({ resumeHandle, addBudgetUsd: 1 }, { script: [open, payWith("pay-again", declared), (request) => {
    told = JSON.stringify(request.context.evidenceLoop?.evidence ?? null);
    return kioskComplete("The ticket was already paid.");
  }] });
  expect(lane.client.screen()).toBe("checkout-moved");
  return told;
}

describe("a lasting act of an environment, in a real attempt", () => {
  it("that the model declared nothing for is on record before it is sent", async () => {
    const kept = keptRecords();
    const asked: string[][] = [];
    const lane = await kioskLane(cleanups, { screens: screens(), on: TICKET_TRANSITIONS });
    whenAsked(lane, "pay", () => {
      asked.push(pays(kept.at(-1)));
      return "answer";
    });
    await payAndRunOut(lane, []);
    // What the store held as the client was asked to pay: written before anything was sent, by the environment's own word.
    expect(asked).toEqual([["may_have_landed move_money"]]);
    expect(pays(kept.at(-1))).toEqual(["landed move_money"]);
  });

  it("whose client is away when it is called is neither sent nor put on the record; carried on once the client is back, it goes on the record before it is sent, and is known again", async () => {
    const kept = keptRecords();
    const asked: string[][] = [];
    const lane = await kioskLane(cleanups, { screens: screens(), on: TICKET_TRANSITIONS });
    const client = kioskClientPresence(lane);
    whenAsked(lane, "pay", () => {
      asked.push(pays(kept.at(-1)));
      return "answer";
    });
    // The client is gone by the time the payment is called: the run waits for one (t1138), and nothing of it is sent or kept.
    const first = await lane.run({ spec: kioskSpec(), options: { judge: "off", mode: "explore", budgetUsd: 0.01 } }, { script: [
      NO_DATA, open, (request) => {
        client.leave();
        const pay = payWith("pay", []);
        return typeof pay === "function" ? pay(request) : pay;
      }, ...SPEND
    ] });
    expect(first.result).toMatchObject({ status: "waiting_for_person", waitingReason: "client", resumeHandle: expect.any(String) });
    expect(asked).toEqual([]);
    expect(pays(kept.at(-1))).toEqual([]);
    expect(paid(lane)).toEqual([]);

    await client.comeBack();
    let told = "";
    await lane.run({ resumeHandle: first.result.resumeHandle!, addBudgetUsd: 1 }, { script: [
      payWith("pay", []), (request) => kioskAction("done", "tap", { target: shownId(request, "Done") }), open, payWith("pay-again", []), (request) => {
        told = JSON.stringify(request.context.evidenceLoop?.evidence ?? null);
        return kioskComplete("The ticket was already paid.");
      }
    ] });
    // What the store held as the client was asked to pay: written before anything was sent, by the environment's own word.
    expect(asked).toEqual([["may_have_landed move_money"]]);
    expect(pays(kept.at(-1))).toEqual(["landed move_money"]);
    expect(lane.client.screen()).toBe("checkout-moved");
    expect(told).toContain("attempt.act_already_done");
    expect(paid(lane)).toEqual(["r-pay"]);
  });

  it("whose target never comes leaves nothing on the record and is never sent", async () => {
    const kept = keptRecords();
    const lane = await kioskLane(cleanups, { screens: screens(), on: TICKET_TRANSITIONS });
    let told = "";
    await lane.run({ spec: kioskSpec(), options: { judge: "off", mode: "explore", budgetUsd: 0.01 } }, { script: [
      NO_DATA, open, (request) => {
        const decision = kioskAction("pay", "pay", { target: shownId(request, "Pay"), amount: 18 }, []);
        void lane.send("client.state_update", { state: { view: ticketScreens().receipt } as unknown as JsonObject, metadata: { domainId: "kiosk", inputId: "kiosk.view" } });
        return decision;
      }, (request) => {
        told = JSON.stringify(request.context.evidenceLoop?.evidence ?? null);
        return SPEND[0] as JsonObject;
      }, ...SPEND.slice(1)
    ] });
    expect(told).toContain("environment.node.");
    expect(paid(lane)).toEqual([]);
    expect(kept.flatMap((record) => pays(record))).toEqual([]);
  });

  it("that its target alone says lasts is on record before it is sent, and is known again", async () => {
    const kept = keptRecords();
    const asked: string[][] = [];
    const send = (ref: string, path: string) => kioskNode(ref, { role: "button", text: "Send", handle: "send", path }, ["tap"]);
    const form = (node: ReturnType<typeof kioskNode>) => ({ settled: true, nodes: [kioskNode("r-heading", { role: "heading", text: "Message", path: "screen/heading" }), node] });
    const sent = { settled: true, nodes: [kioskNode("r-heading", { role: "heading", text: "Message sent", path: "screen/heading" }), kioskNode("r-done", { role: "button", text: "Done", handle: "done", path: "screen/done" }, ["tap"])] };
    const lane = await kioskLane(cleanups, { screens: { form: form(send("r-send", "screen/send")), sent, "form-moved": form(send("r-send-moved", "screen/footer/send")) }, on: [
      { action: "tap", from: "form", target: "r-send", to: "sent" }, { action: "tap", from: "sent", target: "r-done", to: "form-moved" }, { action: "tap", from: "form-moved", target: "r-send-moved", to: "sent" }
    ] });
    const press: KioskDecision = (request) => kioskAction("press", "tap", { target: shownId(request, "Send") });
    whenAsked(lane, "tap", () => {
      asked.push(pays(kept.at(-1)));
      return "answer";
    });
    const first = await lane.run({ spec: kioskSpec({ goal: "Send the message once, then press Done.", start: "form", scope: { acts: ["send"] } }), options: { judge: "off", mode: "explore", budgetUsd: 0.01 } }, { script: [
      NO_DATA, press, (request) => kioskAction("done", "tap", { target: shownId(request, "Done") }), ...SPEND
    ] });
    expect(asked[0]).toEqual(["may_have_landed send_or_publish"]);
    expect(pays(kept.at(-1))).toEqual(["landed send_or_publish"]);
    let told = "";
    await lane.run({ resumeHandle: first.result.resumeHandle!, addBudgetUsd: 1 }, { script: [(request) => kioskAction("press-again", "tap", { target: shownId(request, "Send") }), (request) => {
      told = JSON.stringify(request.context.evidenceLoop?.evidence ?? null);
      return kioskComplete("The message was already sent.");
    }] });
    expect(told).toContain("attempt.act_already_done");
    expect(lane.client.performed().filter(({ refs }) => refs.target?.startsWith("r-send"))).toHaveLength(1);
  });

  it("whose answer never comes is on record as what it was sent as, and is not sent by the attempt that carries on", async () => {
    const kept = keptRecords();
    const lane = await kioskLane(cleanups, { screens: screens(), on: TICKET_TRANSITIONS });
    const asSent: (AutomationStudioAttemptActRecordData | undefined)[] = [];
    whenAsked(lane, "pay", () => {
      asSent.push(kept.at(-1));
      return "never_answer";
    });
    const first = await lane.run({ spec: kioskSpec(), options: { judge: "off", mode: "explore", budgetUsd: 0.01 } }, { script: [NO_DATA, open, payWith("pay", []), ...SPEND] });
    // What a host that went down then would find: written before the send, in the form the step is saved in.
    const acts = (data: AutomationStudioAttemptActRecordData | undefined) => (data?.acts ?? []).filter(({ undeclared }) => !undeclared);
    expect(asSent).toHaveLength(1);
    expect(pays(asSent[0])).toEqual(["may_have_landed move_money"]);
    expect(acts(asSent[0])[0]!.targets).toHaveLength(1);
    expect(pays(kept.at(-1))).toEqual(["may_have_landed move_money"]);
    expect(acts(kept.at(-1))[0]!.targets).toEqual(acts(asSent[0])[0]!.targets);
    let told = "";
    await lane.run({ resumeHandle: first.result.resumeHandle!, addBudgetUsd: 1 }, { script: [payWith("pay-again", []), (request) => {
      told = JSON.stringify(request.context.evidenceLoop?.evidence ?? null);
      return kioskComplete("The ticket may have been paid.");
    }] });
    expect(told).toContain("attempt.act_effect_unknown");
    expect(asSent).toHaveLength(1);
  });

  it("that landed is not made again by a pass of the Flow's own steps", async () => {
    const lane = await kioskLane(cleanups, { screens: screens(), on: TICKET_TRANSITIONS });
    let told = "";
    await lane.run({ spec: kioskSpec(), options: { judge: "off", mode: "explore", budgetUsd: 0.01 } }, { script: [
      NO_DATA, open, payWith("pay", []), (request) => kioskAction("done", "tap", { target: shownId(request, "Done") }), open,
      { kind: "tool_call", callId: "forward", toolId: "core.run_flow", input: { from: 3 } },
      (request) => {
        told = JSON.stringify(request.context.evidenceLoop?.evidence ?? null);
        return SPEND[0] as JsonObject;
      }, ...SPEND.slice(1)
    ] });
    expect(lane.client.screen()).toBe("checkout-moved");
    // The pass checks that the step was done, and goes on.
    expect(told).toContain(`"step":3,"actionId":"kiosk.pay","ran":"verified"`);
    expect(paid(lane)).toEqual(["r-pay"]);
  });

  it.each([["declared", ["move_money"]], ["undeclared", []]])("is known again by the attempt that carries the task on, its node moved and under another id: %s", async (_name, declared) => {
    const lane = await kioskLane(cleanups, { screens: screens(), on: TICKET_TRANSITIONS });
    const told = await payAgain(lane, await payAndRunOut(lane, declared), declared);
    expect(told).toContain("attempt.act_already_done");
    expect(paid(lane)).toEqual(["r-pay"]);
  });
});
