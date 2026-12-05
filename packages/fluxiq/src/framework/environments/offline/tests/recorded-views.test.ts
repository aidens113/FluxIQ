// A saved Flow's steps on recorded kiosk views: each target is found by identity in the view the
// recording shows, an act moves the walk to the view it was recorded to lead to, a recorded answer
// stands only for the act it was the answer to, and what is not there is a gap.
import { describe, expect, it } from "vitest";
import { z } from "@fluxiq/sdk";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import { ticketResult } from "../../data/tests/ticket-data.ts";
import { kioskEnvironment, kioskNode, paymentScreen, receiptScreen } from "../../tests/made-up-environment.ts";
import type { EnvironmentWithTrace } from "../index.ts";
import { recordedKiosk, runOnRecording, savedTarget, sent, walked, type RecordedKioskAct, type SavedKioskStep } from "./recorded-kiosk.ts";

const moved = paymentScreen({ payRef: "r-77", payAt: { x: 220, y: 520 }, payFirst: false });
const PAY: RecordedKioskAct = { action: "pay", params: { target: "r-pay", amount: 12.5 }, answer: { status: "succeeded", view: receiptScreen() } };
const pay = (view: EnvironmentView, ref: string): SavedKioskStep => ({ action: "pay", params: { target: savedTarget(view, ref), amount: 12.5 } });
const tap = (view: EnvironmentView, ref: string): SavedKioskStep => ({ action: "tap", params: { target: savedTarget(view, ref) } });
const DONE: RecordedKioskAct = { action: "tap", params: { target: "r-done" }, answer: { status: "succeeded", view: paymentScreen() } };

/** The kiosk with a read that takes values of its own. */
const READS = { ...kioskEnvironment, actions: { ...kioskEnvironment.actions, read: { ...kioskEnvironment.actions.read!, params: z.object({ only: z.string().optional(), wait: z.number().optional() }) } } };

/** A screen of one switch and a button, with nothing secret on it. */
function lampScreen(over: { on?: boolean; note?: string; switchRef?: string; order?: "switch" | "go" } = {}): EnvironmentView {
  const lamp = kioskNode(over.switchRef ?? "r-lamp", { role: "switch", text: "Lamp", value: over.on ? "on" : "off", handle: "lamp", path: "screen/lamp" }, ["tap"]);
  const go = kioskNode("r-go", { role: "button", text: "Go", handle: "go", path: "screen/go" }, ["tap"]);
  return { settled: true, nodes: [kioskNode("r-note", { role: "text", text: over.note ?? "Ready", path: "screen/note" }), ...(over.order === "go" ? [go, lamp] : [lamp, go])] };
}

describe("a saved target on recorded views", () => {
  it("is found by identity in the view the recording shows, whatever place and ref it has there", async () => {
    const trace = await recordedKiosk("moved", moved, [{ ...PAY, params: { target: "r-77", amount: 12.5 } }]);
    const { results, report } = await runOnRecording(trace, [pay(paymentScreen(), "r-pay")]);
    expect(results.map((result) => result.status)).toEqual(["succeeded"]);
    expect(report).toMatchObject({ gaps: [], verdict: { verdict: "pass" } });
  });

  it("is the same act when the client moved it, of itself, between the run's act and the recorded one", async () => {
    // The exploration paid after the screen laid itself out again; the Flow pays as soon as it can, on the first layout.
    const trace = await recordedKiosk("moves-by-itself", receiptScreen(), [{ ...DONE, then: [moved] }, { ...PAY, params: { target: "r-77", amount: 12.5 } }]);
    const { walk, on } = await walked(trace);
    expect(walk.answer(sent("tap", { target: "r-done" }), on(receiptScreen()))).toMatchObject({ status: "answered", entry: 0 });
    expect(walk.answer(sent("pay", { target: "r-pay", amount: 12.5 }), on(paymentScreen()))).toMatchObject({ status: "answered", rule: "act", entry: 1 });
    // A run that waited acts on the moved one.
    const { results, report } = await runOnRecording(trace, [tap(receiptScreen(), "r-done"), pay(paymentScreen(), "r-pay")]);
    expect(results.map((result) => result.status)).toEqual(["succeeded", "succeeded"]);
    expect(report).toMatchObject({ gaps: [], verdict: { verdict: "pass" } });
  });

  it("is never another node that has its old ref", async () => {
    // By the time the recording tapped r-pay, it was Send: a Flow that taps Pay is not answered with it.
    const one = (text: string, handle: string): EnvironmentView => ({ settled: true, nodes: [kioskNode("r-pay", { role: "button", text, handle, path: `screen/${handle}` }, ["tap"])] });
    const trace = await recordedKiosk("swapped", receiptScreen(), [
      { action: "tap", params: { target: "r-done" }, answer: { status: "succeeded", view: one("Pay", "pay") }, then: [one("Send", "send")] },
      { action: "tap", params: { target: "r-pay" }, answer: { status: "succeeded", view: receiptScreen() } }
    ]);
    const { walk, on } = await walked(trace);
    expect(walk.answer(sent("tap", { target: "r-done" }), on(receiptScreen()))).toMatchObject({ status: "answered" });
    expect(walk.answer(sent("tap", { target: "r-pay" }), on(one("Pay", "pay")))).toMatchObject({ status: "gap", code: "missing_transition" });
  });

  it("is not one of two the recorded view cannot tell apart", async () => {
    const button = (ref: string) => kioskNode(ref, { role: "button", text: "Pay", handle: "pay", path: "screen/pay" }, ["tap"]);
    const two: EnvironmentView = { settled: true, nodes: [button("r-a"), button("r-b")] };
    const trace = await recordedKiosk("two", receiptScreen(), [
      { action: "tap", params: { target: "r-done" }, answer: { status: "succeeded", view: { settled: true, nodes: [button("r-a")] } }, then: [two] },
      { action: "tap", params: { target: "r-a" }, answer: { status: "succeeded", view: receiptScreen() } }
    ]);
    const { walk, on } = await walked(trace);
    walk.answer(sent("tap", { target: "r-done" }), on(receiptScreen()));
    expect(walk.answer(sent("tap", { target: "r-a" }), on({ settled: true, nodes: [button("r-a")] }))).toMatchObject({ status: "gap", code: "other_row" });
  });

  it("is a gap when the recorded view does not hold it, even where it is the run's first step", async () => {
    const trace = await recordedKiosk("gone", paymentScreen(), [PAY]);
    const { results, report } = await runOnRecording(trace, [tap(receiptScreen(), "r-done")]);
    expect(results[0]).toMatchObject({ status: "failed", failure: { category: "target_not_found", effect: "unacted" } });
    expect(report.gaps).toEqual([expect.objectContaining({ ordinal: 1, actionType: "kiosk.tap", reason: "missing_transition", fields: ["parameters.target"], wentOn: false })]);
    expect(report.matchedOperations).toEqual([]);
    expect(report.verdict).toMatchObject({ verdict: "inconclusive", reasons: ["missing_transition"] });
  });

  it("is refused when the recorded view holds two it could be, and is a gap there", async () => {
    const twin = (ref: string) => kioskNode(ref, { role: "button", text: "Pay", handle: "pay", path: "screen/actions/pay", area: { x: 10, y: 400, width: 80, height: 30 } }, ["tap", "pay"]);
    const twins: EnvironmentView = { settled: true, nodes: [twin("r-one"), twin("r-two")] };
    const trace = await recordedKiosk("twins", twins, [{ ...PAY, params: { target: "r-two", amount: 12.5 } }]);
    const { results, report } = await runOnRecording(trace, [pay(paymentScreen(), "r-pay")]);
    expect(results[0]).toMatchObject({ failure: { category: "target_ambiguous", effect: "unacted" } });
    expect(report.gaps.map((gap) => gap.reason)).toEqual(["missing_transition"]);
    expect(report.matchedOperations).toEqual([]);
  });

  it("that a later try finds is no gap", async () => {
    const trace = await recordedKiosk("retried", paymentScreen(), [PAY]);
    const { results, report } = await runOnRecording(trace, [tap(receiptScreen(), "r-done"), pay(paymentScreen(), "r-pay")], { goOn: true });
    expect(results.map((result) => result.status)).toEqual(["failed", "succeeded"]);
    expect(report).toMatchObject({ gaps: [], verdict: { verdict: "pass" } });
    // Both tries are counted, in order, so a gap sits on the step that sent it.
    expect(report.commandActions).toEqual(["kiosk.tap", "kiosk.pay"]);
  });
});

describe("the walk over recorded views", () => {
  const LIST = [{ text: "Night ferry" }];

  it("goes to the view an act was recorded to lead to, when the client sends it after its answer", async () => {
    const trace = await recordedKiosk("late-view", paymentScreen(), [
      { action: "pay", params: { target: "r-pay", amount: 12.5 }, answer: { status: "succeeded" }, then: [receiptScreen()] },
      { action: "read", params: {}, answer: { status: "succeeded", data: LIST } },
      DONE,
      { action: "read", params: {}, answer: { status: "succeeded", data: [{ text: "Harbour tour" }] } }
    ]);
    const { results, report } = await runOnRecording(trace, [pay(paymentScreen(), "r-pay"), { action: "read", params: {} }, tap(receiptScreen(), "r-done"), { action: "read", params: {} }]);
    // The recording holds what the client sent; the step's payload is that read by the dispatcher, as live, with the read's account beside its rows.
    expect(results.map((result) => [result.status, result.payload?.data])).toEqual([["succeeded", undefined], ["succeeded", LIST], ["succeeded", undefined], ["succeeded", [{ text: "Harbour tour" }]]]);
    expect(report).toMatchObject({ gaps: [], verdict: { verdict: "pass" } });
  });

  it("takes a typed read's own rows as its result: a Flow that makes it passes, one that does not is never passed, and no secret of it is handed on", async () => {
    const typed = ticketResult(40);
    const trace = await recordedKiosk("typed-read", receiptScreen(), [DONE, { action: "read", params: {}, answer: { status: "succeeded", data: typed as unknown as JsonObject } }]);
    const { results, report } = await runOnRecording(trace, [tap(receiptScreen(), "r-done"), { action: "read", params: {} }]);
    expect(report).toMatchObject({ gaps: [], verdict: { verdict: "pass" } });
    expect(report.end.rows).toHaveLength(40);
    expect(results[1]?.payload?.data).toHaveLength(40);
    expect(JSON.stringify(results)).not.toMatch(/SECRET-|PIN-7F3Q/u);
    expect((await runOnRecording(trace, [tap(receiptScreen(), "r-done")])).report.verdict.verdict).not.toBe("pass");
  });

  it("computes a read from a typed one's rows, and says it was computed", async () => {
    const typed = ticketResult(3);
    const trace = await recordedKiosk("typed-computed", paymentScreen(), [{ action: "read", params: {}, answer: { status: "succeeded", data: typed as unknown as JsonObject } }]);
    const environment: EnvironmentWithTrace = { ...READS, trace: { computeRead: (_call, [read]) => {
      const data = read?.data as { rows: JsonObject[] } | undefined;
      return data === undefined ? undefined : { from: 0, data: { ...data, rows: data.rows.slice(0, 1) } as unknown as JsonObject };
    } } };
    const { results, report } = await runOnRecording(trace, [{ action: "read", params: { only: "first" } }], { environment });
    expect(results[0]?.payload?.data).toHaveLength(1);
    expect(report.matchedOperations[0]).toMatchObject({ answeredFrom: "computed" });
    expect(report.end.rows).toHaveLength(1);
  });

  it("answers a read only in the state it was recorded in", async () => {
    const trace = await recordedKiosk("read-after", paymentScreen(), [PAY, { action: "read", params: {}, answer: { status: "succeeded", data: LIST } }]);
    const { report } = await runOnRecording(trace, [{ action: "read", params: {} }]);
    expect(report.gaps.map((gap) => gap.reason)).toEqual(["other_position"]);
  });

  it("refuses an act left out, and answers no act twice", async () => {
    const trace = await recordedKiosk("twice", lampScreen(), [
      { action: "tap", params: { target: "r-lamp" }, answer: { status: "succeeded", view: lampScreen({ on: true }) } },
      { action: "tap", params: { target: "r-go" }, answer: { status: "succeeded", view: lampScreen({ on: true, note: "Gone" }) } }
    ]);
    const again = await runOnRecording(trace, [tap(lampScreen(), "r-lamp"), tap(lampScreen(), "r-lamp")]);
    expect(again.report.gaps.map((gap) => gap.reason)).toEqual(["argument_mismatch"]);
    const skipped = await runOnRecording(trace, [tap(lampScreen(), "r-go")]);
    expect(skipped.report.verdict.verdict).not.toBe("pass");
  });
});

describe("a recorded answer stands for an act", () => {
  it("that changed nothing only as a no-op: never as an act that landed, and never where the view is another", async () => {
    const same = lampScreen();
    const trace = await recordedKiosk("no-op", same, [
      { action: "tap", params: { target: "r-go" }, answer: { status: "succeeded", view: same } },
      { action: "tap", params: { target: "r-lamp" }, answer: { status: "succeeded", view: lampScreen({ on: true }) } }
    ]);
    // Where the recording tapped it in vain, it is answered the same, as often as it is asked; it need not be repeated.
    const inVain = await runOnRecording(trace, [tap(same, "r-go"), tap(same, "r-go"), tap(same, "r-lamp")]);
    expect(inVain.report).toMatchObject({ gaps: [], verdict: { verdict: "pass" } });
    expect((await runOnRecording(trace, [tap(same, "r-lamp")])).report).toMatchObject({ gaps: [], verdict: { verdict: "pass" } });
    // With the lamp on it might do something, and the recording does not say what.
    const { results, report } = await runOnRecording(trace, [tap(same, "r-lamp"), tap(same, "r-go")]);
    expect(report.gaps.map((gap) => gap.reason)).toEqual(["argument_mismatch"]);
    expect(results.at(-1)?.status).toBe("failed");
  });

  it("that the client refused only on the view it refused it on", async () => {
    const trace = await recordedKiosk("refused", lampScreen(), [
      { action: "tap", params: { target: "r-go" }, answer: { status: "failed", error: "not_yet" } },
      { action: "tap", params: { target: "r-lamp" }, answer: { status: "succeeded", view: lampScreen({ on: true }) } }
    ]);
    const there = await runOnRecording(trace, [tap(lampScreen(), "r-go")]);
    expect(there.results[0]).toMatchObject({ status: "failed" });
    expect(there.report.gaps).toEqual([]);
    const elsewhere = await runOnRecording(trace, [tap(lampScreen(), "r-lamp"), tap(lampScreen(), "r-go")]);
    expect(elsewhere.report.gaps.map((gap) => gap.reason)).toEqual(["argument_mismatch"]);
  });

  it("that may last, or could have changed what no view shows, as one that landed", async () => {
    // Paying left the screen as it was: it may have paid. Typing a PIN shows nothing, and it is needed.
    const screen = paymentScreen();
    const trace = await recordedKiosk("unseen", screen, [
      { action: "type", params: { target: "r-pin", text: "0000" }, answer: { status: "succeeded", view: screen } },
      { action: "pay", params: { target: "r-pay", amount: 12.5 }, answer: { status: "succeeded", view: screen } }
    ]);
    const pin: SavedKioskStep = { action: "type", params: { target: savedTarget(screen, "r-pin"), text: "0000" } };
    expect((await runOnRecording(trace, [pin, pay(screen, "r-pay")])).report).toMatchObject({ gaps: [], verdict: { verdict: "pass" } });
    expect((await runOnRecording(trace, [pin, pay(screen, "r-pay"), pay(screen, "r-pay")])).report.gaps.map((gap) => gap.reason)).toEqual(["would_repeat_act"]);
    expect((await runOnRecording(trace, [pay(screen, "r-pay")])).report.verdict.verdict).not.toBe("pass");
  });

  it("only with the same values", async () => {
    const trace = await recordedKiosk("values", paymentScreen(), [PAY]);
    const { report } = await runOnRecording(trace, [{ action: "pay", params: { target: savedTarget(paymentScreen(), "r-pay"), amount: 99 } }]);
    expect(report.gaps).toEqual([expect.objectContaining({ reason: "missing_transition", fields: ["parameters.amount"] })]);
  });

  it("not where its target is in another state than it was", async () => {
    // The recording switched a lamp that had come on by itself; the Flow switches it while it is off.
    const trace = await recordedKiosk("state", receiptScreen(), [
      { action: "tap", params: { target: "r-done" }, answer: { status: "succeeded", view: lampScreen() }, then: [lampScreen({ on: true })] },
      { action: "tap", params: { target: "r-lamp" }, answer: { status: "succeeded", view: lampScreen() } }
    ]);
    const { walk, on } = await walked(trace);
    walk.answer(sent("tap", { target: "r-done" }), on(receiptScreen()));
    expect(walk.answer(sent("tap", { target: "r-lamp" }), on(lampScreen()))).toMatchObject({ status: "gap", code: "argument_mismatch", refusedEntry: 1 });
  });
});

describe("what an environment says of its own recordings", () => {
  // Tapping Go only changes which screen is in front.
  const moves = { ...kioskEnvironment, trace: { viewMove: (call: { action: string; nodes: Record<string, { text?: unknown }> }) => (call.action === "tap" && call.nodes.target?.text === "Go" ? "relative" as const : undefined) } };
  const away = lampScreen({ note: "Elsewhere" });

  it("lets a Flow leave out a call that only moved the view, and never an act", async () => {
    const trace = await recordedKiosk("detour", lampScreen(), [
      { action: "tap", params: { target: "r-go" }, answer: { status: "succeeded", view: away } },
      { action: "tap", params: { target: "r-go" }, answer: { status: "succeeded", view: lampScreen() } },
      { action: "tap", params: { target: "r-lamp" }, answer: { status: "succeeded", view: lampScreen({ on: true }) } }
    ]);
    expect((await runOnRecording(trace, [tap(lampScreen(), "r-lamp")], { environment: moves })).report).toMatchObject({ gaps: [], verdict: { verdict: "pass" } });
    expect((await runOnRecording(trace, [tap(lampScreen(), "r-go"), tap(away, "r-go"), tap(lampScreen(), "r-lamp")], { environment: moves })).report).toMatchObject({ gaps: [], verdict: { verdict: "pass" } });
    // Nothing recorded says it only moved, so without the environment's word it is an act the Flow left out.
    expect((await runOnRecording(trace, [tap(lampScreen(), "r-lamp")])).report.verdict.verdict).not.toBe("pass");
  });

  it("is not heard where the call may last", async () => {
    const paying = { ...kioskEnvironment, trace: { viewMove: () => "relative" as const } };
    const trace = await recordedKiosk("lasting-move", paymentScreen(), [PAY, DONE]);
    const { report } = await runOnRecording(trace, [], { environment: paying });
    expect(report.end.skipped).toEqual([0]);
  });

  it("names one place whatever else the view holds, so acts on the rows of a list keep no order", async () => {
    const row = (name: string) => kioskNode(`r-${name}`, { role: "row", text: name, path: `screen/rows/${name}` }, [], { children: [kioskNode(`r-add-${name}`, { role: "button", text: "Add", handle: `add-${name}`, path: `screen/rows/${name}/add` }, ["tap"])] });
    const rows = (taken: readonly string[]): EnvironmentView => ({ settled: true, nodes: [kioskNode("r-count", { role: "text", text: `${taken.length} taken`, path: "screen/count" }), kioskNode("r-rows", { role: "list", text: "Tours", path: "screen/rows" }, [], { children: ["Harbour", "Island"].map(row) })] });
    const trace = await recordedKiosk("rows", rows([]), [
      { action: "tap", params: { target: "r-add-Harbour" }, answer: { status: "succeeded", view: rows(["Harbour"]) } },
      { action: "tap", params: { target: "r-add-Island" }, answer: { status: "succeeded", view: rows(["Harbour", "Island"]) } }
    ]);
    const other = [tap(rows([]), "r-add-Island"), tap(rows([]), "r-add-Harbour")];
    const onePlace = { ...kioskEnvironment, trace: { place: () => "tours" } };
    expect((await runOnRecording(trace, other, { environment: onePlace })).report).toMatchObject({ gaps: [], verdict: { verdict: "pass" } });
    // Without it each view is its own place, so the other order is a gap and not a wrong answer.
    expect((await runOnRecording(trace, other)).report.gaps.map((gap) => gap.reason)).toEqual(["other_position"]);
  });

  it("leaves out of a call what makes it no other call, and computes a read from recorded ones", async () => {
    const trace = await recordedKiosk("read", paymentScreen(), [{ action: "read", params: { wait: 5 }, answer: { status: "succeeded", data: [{ text: "Night ferry" }, { text: "Harbour tour" }] } }]);
    const environment: EnvironmentWithTrace = {
      ...READS,
      trace: {
        comparedParams: ({ params: { wait: _wait, ...rest } }) => rest,
        computeRead: (call, recorded) => {
          const [read] = recorded;
          return Array.isArray(read?.data) ? { from: 0, data: read.data.filter((each) => JSON.stringify(each) === JSON.stringify({ text: call.params.only })) } : undefined;
        }
      }
    };
    const read = await runOnRecording(trace, [{ action: "read", params: { wait: 900 } }], { environment });
    expect(read.report).toMatchObject({ gaps: [], verdict: { verdict: "pass" } });
    const computed = await runOnRecording(trace, [{ action: "read", params: { only: "Night ferry" } }], { environment });
    expect(computed.results[0]?.payload).toMatchObject({ data: [{ text: "Night ferry" }], extraction: { recordCount: 1 } });
    expect(computed.report.matchedOperations[0]).toMatchObject({ answeredFrom: "computed" });
  });

  it("says when a reply changed nothing that its view cannot show, and how long a call waits", async () => {
    // The note ticks by itself, so no view shows that the tap did nothing: the client says it.
    const ticking = [lampScreen({ note: "10:00" }), lampScreen({ note: "10:01" }), lampScreen({ note: "10:01", on: true })] as const;
    const trace = await recordedKiosk("said-nothing", ticking[0], [
      { action: "tap", params: { target: "r-go" }, answer: { status: "succeeded", view: ticking[1], data: [{ did: "nothing" }] } },
      { action: "tap", params: { target: "r-lamp" }, answer: { status: "succeeded", view: ticking[2] } }
    ]);
    const environment: EnvironmentWithTrace = { ...kioskEnvironment, trace: { changedNothing: (reply) => JSON.stringify(reply.payload.data) === JSON.stringify([{ did: "nothing" }]) } };
    expect((await runOnRecording(trace, [tap(ticking[0], "r-go")], { environment })).report.end.skipped).toEqual([1]);
    expect((await runOnRecording(trace, [tap(ticking[0], "r-lamp")], { environment })).report).toMatchObject({ gaps: [], verdict: { verdict: "pass" } });
    expect((await runOnRecording(trace, [tap(ticking[0], "r-go")])).report.end).toMatchObject({ used: [0], skipped: [1] });

    const read = await recordedKiosk("waits", paymentScreen(), [{ action: "read", params: { wait: 50 }, answer: { status: "succeeded", data: [{ text: "Night ferry" }] } }]);
    const waiting: EnvironmentWithTrace = { ...READS, trace: { comparedParams: () => ({}), waitMs: ({ params }) => (typeof params.wait === "number" ? params.wait : undefined) } };
    expect((await runOnRecording(read, [{ action: "read", params: { wait: 90 } }], { environment: waiting })).report.gaps).toEqual([]);
    expect((await runOnRecording(read, [{ action: "read", params: { wait: -1 } }], { environment: waiting })).report.gaps.map((gap) => gap.reason)).toEqual(["wait_shorter_than_recorded"]);
  });
});

describe("an act that took its target away", () => {
  it("is answered as recorded, and marked as one that may be gone the next time", async () => {
    const notice = kioskNode("r-close", { role: "button", text: "Close notice", handle: "close", path: "screen/notice" }, ["tap"]);
    const noticed: EnvironmentView = { ...lampScreen(), nodes: [notice, ...lampScreen().nodes] };
    const trace = await recordedKiosk("notice", noticed, [
      { action: "tap", params: { target: "r-close" }, answer: { status: "succeeded", view: lampScreen() } },
      { action: "tap", params: { target: "r-lamp" }, answer: { status: "succeeded", view: lampScreen({ on: true }) } }
    ]);
    const { report } = await runOnRecording(trace, [tap(noticed, "r-close"), tap(lampScreen(), "r-lamp")]);
    expect(report.matchedOperations.map((answered) => answered.mayBeGoneNextTime)).toEqual([true, false]);
    expect(report.verdict.verdict).toBe("pass");
  });
});

describe("a saved step whose recorded answer was lost", () => {
  const lost = (then?: EnvironmentView): RecordedKioskAct => ({ action: "tap", params: { target: "r-lamp" }, answer: { status: "unknown" }, ...(then === undefined ? {} : { then: [then] }) });

  it("stops covering the run with act_answer_lost instead of acting as a recorded failure, even when the recording then shows another view", async () => {
    const withView = await recordedKiosk("lost-and-landed", lampScreen(), [lost(lampScreen({ on: true }))]);
    const first = await runOnRecording(withView, [tap(lampScreen(), "r-lamp")]);
    expect(first.results.map((result) => result.status)).toEqual(["failed"]);
    expect(first.report.gaps).toEqual([expect.objectContaining({ actionType: "kiosk.tap", reason: "act_answer_lost", cause: "state_rule", wentOn: false })]);
    expect(first.report.verdict).toMatchObject({ verdict: "inconclusive" });

    const withoutView = await recordedKiosk("lost-and-unseen", lampScreen(), [lost()]);
    const second = await runOnRecording(withoutView, [tap(lampScreen(), "r-lamp")]);
    expect(second.results.map((result) => result.status)).toEqual(["failed"]);
    expect(second.report.gaps).toEqual([expect.objectContaining({ actionType: "kiosk.tap", reason: "act_answer_lost", cause: "state_rule", wentOn: false })]);
    expect(second.report.verdict).toMatchObject({ verdict: "inconclusive" });
  }, 20_000);
});
