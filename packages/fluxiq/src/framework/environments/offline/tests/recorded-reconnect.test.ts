// A saved Flow's steps on a kiosk recording whose client left and came back (t1142): what it showed on each session is
// that session's own, an act whose answer was lost is the act the run was told of, and a place the recording does not
// hold is not covered.
import { describe, expect, it } from "vitest";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";
import { paymentScreen, receiptScreen } from "../../tests/made-up-environment.ts";
import { runOnRecording, savedTarget, type RecordedKioskAct, type SavedKioskStep } from "./recorded-kiosk.ts";
import { recordedReconnect } from "./recorded-reconnect.ts";

const moved = paymentScreen({ payRef: "r-77", payAt: { x: 220, y: 520 }, payFirst: false });
const DONE: RecordedKioskAct = { action: "tap", params: { target: "r-done" }, answer: { status: "succeeded", view: paymentScreen() } };
const PAY = { action: "pay", params: { target: "r-pay", amount: 12.5 } };
const PAID: RecordedKioskAct = { ...PAY, answer: { status: "succeeded", view: receiptScreen() } };
const tap = (view: EnvironmentView, ref: string): SavedKioskStep => ({ action: "tap", params: { target: savedTarget(view, ref) } });
const pay: SavedKioskStep = { action: "pay", params: { target: savedTarget(paymentScreen(), "r-pay"), amount: 12.5 } };
const read: SavedKioskStep = { action: "read", params: {} };
const LIST = [{ text: "Night ferry" }];

describe("a recording whose client left and came back", () => {
  it("is run through as one, with what the client showed where it came back", async () => {
    const trace = await recordedReconnect("between-acts", receiptScreen(), async (kiosk) => {
      await kiosk.act(DONE);
      kiosk.leave();
      // The screen laid itself out again while it was gone: another place, another ref.
      await kiosk.comeBack(moved);
      await kiosk.act({ ...PAID, params: { target: "r-77", amount: 12.5 } });
      await kiosk.act({ action: "read", params: {}, answer: { status: "succeeded", data: LIST } });
    });
    const { results, report } = await runOnRecording(trace, [tap(receiptScreen(), "r-done"), pay, read]);
    expect(report).toMatchObject({ refusal: null, gaps: [], verdict: { verdict: "pass" }, recordedOperations: 3 });
    expect(results.map((result) => result.status)).toEqual(["succeeded", "succeeded", "succeeded"]);
    expect(report.end.rows).toHaveLength(1);
  });

  it("reads a lost act the client says it did as done, and no Flow may leave it out or do it twice", async () => {
    let asked = 0;
    const trace = await recordedReconnect("lost-landed", paymentScreen(), async (kiosk) => {
      const told = await kiosk.lost(PAY, async () => {
        kiosk.leave();
        await kiosk.comeBack(receiptScreen());
      });
      expect(told).toMatchObject({ status: "succeeded" });
      await kiosk.act({ action: "read", params: {}, answer: { status: "succeeded", data: LIST } });
    }, (commandId) => {
      asked += 1;
      return { commandId, state: "landed", result: { commandId, status: "succeeded", payload: { view: receiptScreen() as unknown as JsonObject } } };
    });
    expect(asked).toBe(1);
    const { results, report } = await runOnRecording(trace, [pay, read], { waitMs: 60 });
    expect(results.map((result) => result.status)).toEqual(["succeeded", "succeeded"]);
    expect(report).toMatchObject({ gaps: [], verdict: { verdict: "pass" }, refusedDeliveries: [] });
    expect((await runOnRecording(trace, [read], { waitMs: 60 })).report.verdict.verdict).not.toBe("pass");
    const twice = await runOnRecording(trace, [pay, pay], { waitMs: 60 });
    expect(twice.report.matchedOperations).toHaveLength(1);
    expect(twice.report.verdict.verdict).not.toBe("pass");
  });

  it("stops covering a run at a lost act nobody could vouch for, never answering as a failure of the Flow", async () => {
    const trace = await recordedReconnect("lost-unknown", paymentScreen(), async (kiosk) => {
      const told = await kiosk.lost(PAY, async () => {
        kiosk.leave();
        await kiosk.comeBack(paymentScreen());
      });
      expect(told.status).not.toBe("succeeded");
    });
    const { results, report } = await runOnRecording(trace, [pay], { waitMs: 60 });
    expect(results[0]!.status).not.toBe("succeeded");
    expect(report.gaps).toEqual([expect.objectContaining({ actionType: "kiosk.pay", reason: "act_answer_lost", cause: "state_rule", wentOn: false })]);
    expect(report.verdict).toMatchObject({ verdict: "inconclusive" });
    expect(report.matchedOperations).toEqual([]);
    expect(report.end.used).toEqual([]);
  });

  it("does not cover a step sent where the client came back and showed nothing, and takes no screen from before for it", async () => {
    const trace = await recordedReconnect("unseen", receiptScreen(), async (kiosk) => {
      await kiosk.act(DONE);
      kiosk.leave();
      await kiosk.comeBack();
      await kiosk.act(PAID);
      await kiosk.act({ action: "read", params: {}, answer: { status: "succeeded", data: LIST } });
    });
    const { results, report } = await runOnRecording(trace, [tap(receiptScreen(), "r-done"), pay, read]);
    expect(results.map((result) => result.status)).toEqual(["succeeded", "failed"]);
    expect(report.gaps).toEqual([expect.objectContaining({ actionType: "kiosk.pay", reason: "client_view_not_recorded", cause: "state_rule", wentOn: false })]);
    expect(report.verdict).toMatchObject({ verdict: "inconclusive" });
    // A step that looks for something the old screen never held is no different: the old screen says nothing.
    const other = await runOnRecording(trace, [tap(receiptScreen(), "r-done"), tap(receiptScreen(), "r-done")]);
    expect(other.report.gaps).toEqual([expect.objectContaining({ actionType: "kiosk.tap", reason: "client_view_not_recorded", fields: ["parameters.target"] })]);
  });
});
