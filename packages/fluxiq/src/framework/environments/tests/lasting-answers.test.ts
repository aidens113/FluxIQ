// What a call is taken to have done, by every way Core makes one: live, replayed
// and as a saved step, whose environment says nothing of what lasts.

import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { memoryCaptures } from "../data/tests/memory-captures.ts";
import { ticketResult } from "../data/tests/ticket-data.ts";
import { asked, done, makeCall, plainKioskContext, plainScreen, reported, savedParameters, type PlainKioskAnswer, type PlainKioskPath } from "./plain-kiosk.ts";

const SLOW = 30_000;
const PATHS: readonly PlainKioskPath[] = ["live", "replay", "io", "runtime"];
const DECLARED = ["create_new"];
const unacted = { category: "timeout", code: "kiosk.lost", retryable: true, stage: "dispatch", effect: "unacted" } as const;
const { rows: _rows, ...streamed } = ticketResult(2);
const recordsCapture = { version: 1, captureId: "capture.1", datasetId: "tickets" };
const data = (held: unknown): JsonObject => ({ data: held as JsonValue });

/** Answers that do not say whether the act was made, whatever else their client says beside them. */
const UNSETTLED: ReadonlyArray<[string, PlainKioskAnswer]> = [
  ["interrupted", reported({ status: "interrupted" })],
  ["interrupted, with a record that it did nothing", reported({ status: "interrupted", failure: unacted })],
  ["interrupted, as a failure that did nothing", reported({ status: "failed", failure: unacted, payload: { status: "interrupted" } })],
  ["an answer its client did not keep", reported({ status: "failed", failure: unacted, payload: { status: "answer_not_kept" } })],
  ["not known, and not lasting by its client's word", reported({ status: "failed", failure: unacted, payload: { status: "unknown_not_lasting" } })],
  ["unknown", reported({ status: "unknown", failure: unacted })],
  ["timed out", reported({ status: "timed_out" })],
  ["asked: still running", asked({ state: "running" })],
  ["asked: unknown", asked({ state: "unknown" })],
  ["asked: unknown, and not lasting by its client's word", asked({ state: "unknown", lasting: false })],
  ["asked: kept as interrupted", asked({ state: "landed", result: { commandId: "command", status: "interrupted", failure: unacted } })],
  ["asked: kept as an answer it did not keep", asked({ state: "landed", result: { commandId: "command", status: "failed", failure: unacted, payload: { status: "answer_not_kept" } } })],
  ["nobody to ask", asked(undefined)],
  ["no answer", () => ({ status: "unanswered", code: "client.no_answer" })],
  ["failed, with no record", reported({ status: "failed", error: "kiosk.went_wrong" })],
  ["failed, with a record that says nothing of the act", reported({ status: "failed", failure: { category: "target_not_found", code: "kiosk.gone", retryable: true } })],
  ["rows the gateway could not verify", () => ({ status: "answered", result: { commandId: "command", status: "failed", error: "capture.receipt_not_authorized", message: "Source capture could not be verified for this command." } })],
  ["rows it had to stream and did not", () => ({ status: "answered", result: { commandId: "command", status: "failed", error: "capture.required_not_finished" } })]
];

describe.each(PATHS)("a lasting act made %s", (path) => {
  it.each(UNSETTLED)("is sent once and stays on the record: %s", async (_name, answer) => {
    const call = await makeCall(path, "press", DECLARED, [answer, done]);
    expect(call.sent).toHaveLength(1);
    expect(call.sent[0]).toMatchObject({ lasting: true });
    expect(call.states).toEqual(["may_have_landed"]);
    expect(call.said).not.toMatch(/done|replayed|succeeded/u);
  }, SLOW);

  it("is done once it is found done", async () => {
    const call = await makeCall(path, "press", DECLARED, [asked({ state: "landed", result: { commandId: "command", status: "succeeded" } })]);
    expect(call.sent).toHaveLength(1);
    expect(call.states).toEqual(["landed"]);
  }, SLOW);

  it("is made again where it was never received, was never sent, or was refused before it was made", async () => {
    const never: PlainKioskAnswer[] = [asked({ state: "not_seen" }), () => ({ status: "refused_unsent", code: "gateway.not_ready" }), reported({ status: "failed", failure: { category: "unexpected_state", code: "kiosk.busy", retryable: true, effect: "unacted" } })];
    for (const answer of never) {
      const call = await makeCall(path, "press", DECLARED, [answer, done]);
      expect(call.sent).toHaveLength(2);
      expect(call.states).toEqual(["landed"]);
    }
  }, SLOW);

  it("leaves nothing on the record where it was never sent, or was refused for good", async () => {
    const refused = await makeCall(path, "press", DECLARED, [() => ({ status: "refused_unsent", code: "gateway.not_ready" })]);
    expect(refused.states).toEqual([]);
    const closed = await makeCall(path, "press", DECLARED, [reported({ status: "failed", failure: { category: "unexpected_state", code: "kiosk.closed", retryable: false, effect: "unacted" } })]);
    expect(closed.sent).toHaveLength(1);
    expect(closed.states).toEqual([]);
  }, SLOW);

  it("that answered with rows nobody can read is made once, and stays on the record", async () => {
    for (const held of [{ ...ticketResult(2), coverage: {} }, { ...streamed, recordsCapture }]) {
      const call = await makeCall(path, "list", DECLARED, [reported({ status: "succeeded", payload: data(held) })]);
      expect(call.sent).toHaveLength(1);
      expect(call.states).toEqual([path === "live" || path === "replay" ? "landed" : "may_have_landed"]);
      expect(call.said).not.toMatch(/replayed|succeeded/u);
    }
  }, SLOW);
});

describe.each(PATHS)("a call that does not last, made %s", (path) => {
  const NOT_LASTING = UNSETTLED.filter(([name]) => !name.startsWith("failed") && !name.startsWith("rows"));

  /** The answer, with the screen as the call left it sent before it. */
  const showing = (says: string, answer: PlainKioskAnswer): PlainKioskAnswer => (command, show) => {
    show(plainScreen(says));
    return answer(command, show);
  };

  it.each(NOT_LASTING)("is not made again where nothing shows what it did: %s", async (_name, answer) => {
    const call = await makeCall(path, "press", [], [answer, done]);
    expect(call.sent).toHaveLength(1);
    expect(call.sent[0]).toMatchObject({ lasting: false });
    expect(call.said).not.toMatch(/done|replayed|succeeded/u);
  }, SLOW);

  it.each(NOT_LASTING)("is made once where the screen shows it was: %s", async (name, answer) => {
    const call = await makeCall(path, "press", [], [showing("Saved", answer), done]);
    expect(call.sent).toHaveLength(1);
    // What still runs is not done by a screen that something else may have changed.
    if (name.includes("running")) expect(call.said).not.toMatch(/done|replayed|succeeded/u);
    else expect(call.said).toMatch(/done|replayed|succeeded/u);
  }, SLOW);

  it.each(NOT_LASTING)("is made again only where the screen shows it did nothing, and its client has not said it runs: %s", async (name, answer) => {
    const call = await makeCall(path, "press", [], [showing("Ready", answer), done]);
    expect(call.sent).toHaveLength(name.includes("running") ? 1 : 2);
  }, SLOW);

  it("that reads is not read again while its client says it runs", async () => {
    const call = await makeCall(path, "list", [], [asked({ state: "running" }), reported({ status: "succeeded", payload: data(ticketResult(2)) })]);
    expect(call.sent).toHaveLength(1);
  }, SLOW);

  it("that reads is read again where its answer was lost or it was never sent", async () => {
    const rows = reported({ status: "succeeded", payload: data(ticketResult(2)) });
    for (const answer of [reported({ status: "interrupted" }), () => ({ status: "unanswered", code: "client.no_answer" }) as const, () => ({ status: "refused_unsent", code: "gateway.not_ready" }) as const]) {
      const call = await makeCall(path, "list", [], [answer, rows]);
      expect(call.sent).toHaveLength(2);
      expect(call.said).toMatch(/done|replayed|succeeded/u);
    }
  }, SLOW);
});

describe("a dispatched step", () => {
  const dispatched = async (answer: PlainKioskAnswer, action: "press" | "list", consequences: readonly "create_new"[]) => {
    const { context } = plainKioskContext([answer]);
    return await context.dispatch({ outputId: `kiosk.${action}`, parameters: savedParameters(context, action), consequences: [...consequences] });
  };

  it.each(UNSETTLED)("that lasts never says it did nothing, and may not be made again: %s", async (_name, answer) => {
    expect(await dispatched(answer, "press", ["create_new"])).toMatchObject({ did: "unknown", failure: { category: "ambiguous_or_unknown", effect: "ambiguous", retryable: false } });
  });

  it("that was never sent did nothing and may be made again, lasting or not", async () => {
    for (const consequences of [["create_new"], []] as const) expect(await dispatched(() => ({ status: "refused_unsent", code: "gateway.not_ready" }), "press", consequences)).toMatchObject({ status: "failed", did: "nothing", error: "gateway.not_ready", failure: { retryable: true, effect: "unacted" } });
  });

  it("that was done, and whose rows cannot be read, was done: its failure is the read's", async () => {
    const outcome = await dispatched(reported({ status: "succeeded", payload: data({ ...streamed, recordsCapture }) }), "list", ["create_new"]);
    expect(outcome).toMatchObject({ status: "failed", did: "acted", failure: { category: "output_not_observed", retryable: false } });
    expect(outcome.failure).not.toHaveProperty("effect");
  });

  it("that does not last and whose answer was lost is not known either", async () => {
    expect(await dispatched(() => ({ status: "unanswered", code: "client.no_answer" }), "list", [])).toMatchObject({ lost: true, did: "unknown", failure: { retryable: false, effect: "ambiguous" } });
  });
});

describe("a call nobody answered for", () => {
  it.each([["lasts", DECLARED], ["does not last", []]] as const)("that %s is told as not known, never as refused or as done", async (_name, declared) => {
    const call = await makeCall("live", "press", declared, [() => ({ status: "unanswered", code: "client.no_answer" })]);
    expect(call.live).toMatchObject({ effectApplied: false, resultReason: "outcome_uncertain", failure: { category: "ambiguous_or_unknown", effect: "ambiguous", retryable: false } });
    expect((call.live!.evidence as JsonObject).note).toMatch(/was sent, and whether it took effect is not known/u);
    expect(call.states).toEqual(declared.length > 0 ? ["may_have_landed"] : []);
  }, SLOW);

  it("is told as running where its client says so", async () => {
    const call = await makeCall("live", "press", [], [asked({ state: "running" })]);
    expect((call.live!.evidence as JsonObject).note).toMatch(/still running/u);
  }, SLOW);

  it("is told as made where the screen shows it", async () => {
    const call = await makeCall("live", "press", [], [(_command, show) => {
      show(plainScreen("Saved"));
      return { status: "unanswered", code: "client.no_answer" };
    }]);
    expect(call.live).toMatchObject({ effectApplied: true, resultCode: "kiosk.press.done" });
    expect((call.live!.evidence as JsonObject).note).toMatch(/shows it was done/u);
  }, SLOW);

  it("is told as having done nothing where each look shows that", async () => {
    const call = await makeCall("live", "press", [], [(_command, show) => {
      show(plainScreen());
      return { status: "unanswered", code: "client.no_answer" };
    }]);
    expect(call.sent.length).toBeGreaterThan(1);
    expect(call.live).toMatchObject({ effectApplied: false, failure: { effect: "unacted" } });
    expect(call.live).not.toHaveProperty("resultReason");
  }, SLOW);
});

describe("a lasting act whose rows cannot be kept", () => {
  it("is told as made, with what could not be read of it, and is not made again", async () => {
    const { writer, reader } = memoryCaptures();
    const captures = { available: () => true, reader: () => reader, open: async () => ({ writer, close: async () => undefined }) };
    const streamedAnswer = reported({ status: "succeeded", payload: { ...data({ ...streamed, recordsCapture }), datasetCaptures: [{ ...recordsCapture, state: "complete", recordCount: 2, byteCount: 2, chunkCount: 1, digest: "0", exclusions: { count: 0, reasons: [] }, issues: [] }] as unknown as JsonValue } });
    const unread = await makeCall("live", "list", DECLARED, [streamedAnswer], { captures });
    expect(unread).toMatchObject({ said: "kiosk.list.done", states: ["landed"], live: { effectApplied: true, evidence: { unread: { code: "environment.data_capture_unread" } } } });
    expect(unread.sent).toHaveLength(1);

    const full = { available: () => true, reader: () => reader, open: async () => ({ writer: memoryCaptures({ failAtSequence: 0 }).writer, close: async () => undefined }) };
    for (const path of ["live", "replay"] as const) {
      const unkept = await makeCall(path, "list", DECLARED, [reported({ status: "succeeded", payload: data(ticketResult(2)) })], { captures: full });
      expect(unkept).toMatchObject({ states: ["landed"], live: { effectApplied: true } });
      expect(JSON.stringify(unkept.live!.evidence)).toContain("environment.data_capture_unwritten");
      expect(JSON.stringify(unkept.live!.evidence)).toContain("Harbour tour 1");
      expect(unkept.sent).toHaveLength(1);
    }
  }, SLOW);
});

describe("a read whose rows cannot be kept", () => {
  it.each(["live", "replay"] as const)("shows what was read, says it was not kept, and is no result: %s", async (path) => {
    const { reader } = memoryCaptures();
    const captures = [
      { available: () => true, reader: () => reader, open: async () => ({ writer: memoryCaptures({ failAtSequence: 1 }).writer, close: async () => undefined }) },
      { available: () => true, reader: () => reader, open: async () => Promise.reject(new Error("the disk is full")) }
    ];
    for (const each of captures) {
      const call = await makeCall(path, "list", [], [reported({ status: "succeeded", payload: data(ticketResult(2)) })], { captures: each });
      expect(call.sent).toHaveLength(1);
      expect(call.live).toMatchObject({ effectApplied: false, evidence: { ok: false, code: "environment.data_capture_unwritten" }, failure: { category: "output_not_observed", code: "environment.data_capture_unwritten", retryable: false } });
      expect(JSON.stringify(call.live!.evidence)).toContain("Harbour tour 1");
      expect(call.live!.draft?.proposes ?? false).toBe(false);
      expect(call.live!.outputs?.rows).toBeUndefined();
      expect(JSON.stringify(call.live)).not.toContain("disk is full");
    }
  }, SLOW);
});

describe("a step a person is needed for", () => {
  it("keeps on the record what it may have done before they were", async () => {
    for (const path of ["live", "replay"] as const) {
      const call = await makeCall(path, "press", DECLARED, [reported({ status: "person_needed", payload: { view: plainScreen() as unknown as JsonObject } })]);
      expect(call.sent).toHaveLength(1);
      expect(call.live).toMatchObject({ failure: { category: "user_intervention_required", effect: "ambiguous" } });
      expect(call.states).toEqual(["may_have_landed"]);
    }
  }, SLOW);
});
