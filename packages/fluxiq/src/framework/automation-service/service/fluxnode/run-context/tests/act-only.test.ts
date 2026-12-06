// @fluxiq-test-group real-sql
// A FluxNode whose spec says it returns nothing (its outputs admit only the empty object) is known to ask for no data
// before its first model call, so an act-only run completes without the model declaring it (t1134, r2-f); and every
// task that may want data is still made to declare. Run on the made-up kiosk, through the one FluxNode door.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FluxNodeSpecInput } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioLlmTaskRequest } from "../../../../../../runtime/llm/index.ts";
import { kioskAction, kioskComplete, kioskLane, kioskSpec, shownId, type KioskDecision, type KioskRun } from "../../../../../tests/kiosk-fluxnode-lane.ts";
import { TICKET_TRANSITIONS, ticketScreens } from "../../../../../tests/kiosk-ticket-screens.ts";
import { judgeReply } from "../../../../tests/service-bootstrap/tests/fixtures.ts";

vi.setConfig({ testTimeout: 600_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

/** Outputs that only `{}` fits. */
const NOTHING_BACK: FluxNodeSpecInput["outputs"] = { type: "object", properties: {}, additionalProperties: false };
const DECLARES = "core.set_result_processing";
const MISSING = "answer_first.processing_declaration_missing";
const NOT_JUDGED_EMPTY = "answer_first.nothing_to_judge";

const open = (callId = "open-ferry"): KioskDecision => (request) => kioskAction(callId, "tap", { target: shownId(request, "Night ferry") });
const pay: KioskDecision = (request) => kioskAction("pay", "pay", { target: shownId(request, "Pay"), amount: 18 }, ["move_money"]);
const done: KioskDecision = (request) => kioskAction("done", "tap", { target: shownId(request, "Done") });
const answered = (answer: string) => ({ kind: "complete", result: { summary: answer, answer } });

const lane = async () => await kioskLane(cleanups, { screens: ticketScreens(), on: TICKET_TRANSITIONS });
const declared = (run: KioskRun) => run.decided.filter((decision) => decision.toolId === DECLARES);
const told = (requests: readonly AutomationStudioLlmTaskRequest[], code: string) => requests.filter((request) => JSON.stringify(request.context).includes(code)).length;

describe("a FluxNode that returns nothing", () => {
  it("completes its lasting act with no declaration asked for, is judged, and replays with no model call", async () => {
    const kiosk = await lane();
    const first = await kiosk.run({ spec: kioskSpec({ outputs: NOTHING_BACK }) }, { script: [open(), pay, done, kioskComplete("Bought one Night ferry ticket.")] });

    expect(first.result).toMatchObject({ status: "achieved", path: "explored", outputs: {}, verdict: { label: "confirmed", by: "judge" } });
    expect(declared(first)).toEqual([]);
    expect(told(first.decisions, MISSING)).toBe(0);
    // The three acts and the completion, then the judge: nothing else was asked.
    expect(first.decisions).toHaveLength(4);
    expect(first.judgeCalls).toHaveLength(1);
    for (let each = 0; each < 2; each += 1) {
      const replayed = await kiosk.run({ name: "kiosk.night-ferry", options: { judge: "off" } });
      expect(replayed.result).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0 } });
    }
    expect(kiosk.client.performed().filter((act) => act.screen === "checkout" || act.screen === "checkout-moved")).toHaveLength(3);
  });

  it("never takes a completion that did nothing as its result, the judge off included", async () => {
    const kiosk = await lane();
    const run = await kiosk.run({ spec: kioskSpec({ outputs: NOTHING_BACK, options: { judge: "off" } }) }, { script: [kioskComplete("Nothing to do."), open(), pay, done, kioskComplete("Bought one Night ferry ticket.")] });

    expect(told(run.decisions, NOT_JUDGED_EMPTY)).toBeGreaterThan(0);
    expect(run.result.status).toBe("achieved");
    expect(run.decisions).toHaveLength(5);
  });

  it("is held to its request by the judge: an answer in words with nothing done is not taken, and the run goes on to act", async () => {
    const kiosk = await lane();
    const run = await kiosk.run({ spec: kioskSpec({ outputs: NOTHING_BACK }) }, { script: [answered("The ticket is bought."), open(), pay, done, kioskComplete("Bought one Night ferry ticket.")], judge: [judgeReply("no", { expected: "A bought ticket.", observed: "No ticket was bought.", defects: [{ kind: "other", row: "the result", requestWords: "Buy one Night ferry ticket" }] })] });

    expect(run.result.status).toBe("achieved");
    expect(run.judgeCalls).toHaveLength(2);
    expect(kiosk.client.performed().some((act) => act.screen === "checkout")).toBe(true);
  });
});

describe("a FluxNode with undeclared outputs lets the confirming judge accept a landed act with no reads, while a question with no act still requires a declaration", () => {
  const listed = "Buy one Night ferry ticket, press Done, and tell me every ticket the kiosk sells.";
  it.each<[string, Partial<FluxNodeSpecInput>]>([
    // r2-f: undeclared outputs with a landed act and no reads bypasses missing-declaration and asks the confirming judge.
    ["no outputs declared, though its scope grants the act and its words name no rows", { goal: listed }],
    ["outputs any value fits", { goal: listed, outputs: {} }],
    ["outputs an object of whatever it finds fits", { goal: listed, outputs: { type: "object" } }]
  ])("%s", async (_what, over) => {
    const kiosk = await lane();
    const run = await kiosk.run({ spec: kioskSpec(over) }, { script: [open(), pay, done, answered("Bought one Night ferry ticket.")] });

    expect(run.result.status).toBe("achieved");
    expect(run.judgeCalls).toHaveLength(1);
    expect(told(run.decisions, MISSING)).toBe(0);
  });

  it("nothing back and no lasting act granted, so only a question is left", async () => {
    const kiosk = await lane();
    const run = await kiosk.run({ spec: kioskSpec({ goal: "Say which tickets the kiosk sells.", outputs: NOTHING_BACK, scope: { acts: [] } }) }, { script: [answered("It sells the Night ferry ticket.")] });

    expect(run.result.status).toBe("stopped");
    expect(run.judgeCalls).toEqual([]);
    expect(told(run.decisions, MISSING)).toBeGreaterThan(0);
  });
});
