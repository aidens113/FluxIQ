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
    let record: AutomationStudioAttemptActRecordData | undefined;
    const asked: string[][] = [];
    const save = AutomationStudioAnswerFirstRunActStore.prototype.save;
    vi.spyOn(AutomationStudioAnswerFirstRunActStore.prototype, "save").mockImplementation(async function (this: AutomationStudioAnswerFirstRunActStore, projectId, flowId, data) {
      await save.call(this, projectId, flowId, data);
      record = structuredClone(data);
    });
    const lane = await kioskLane(cleanups, { screens: screens(), on: TICKET_TRANSITIONS });
    const receive = lane.client.receive.bind(lane.client);
    vi.spyOn(lane.client, "receive").mockImplementation(async (message) => {
      if ((message.payload as { actionType?: string } | undefined)?.actionType === "kiosk.pay") asked.push(pays(record));
      await receive(message);
    });
    await payAndRunOut(lane, []);
    // What the store held as the client was asked to pay: written before anything was sent, by the environment's own word.
    expect(asked).toEqual([["may_have_landed move_money"]]);
    expect(pays(record)).toEqual(["landed move_money"]);
  });

  it.each([["declared", ["move_money"]], ["undeclared", []]])("is known again by the attempt that carries the task on, its node moved and under another id: %s", async (_name, declared) => {
    const lane = await kioskLane(cleanups, { screens: screens(), on: TICKET_TRANSITIONS });
    const told = await payAgain(lane, await payAndRunOut(lane, declared), declared);
    expect(told).toContain("attempt.act_already_done");
    expect(paid(lane)).toEqual(["r-pay"]);
  });
});
