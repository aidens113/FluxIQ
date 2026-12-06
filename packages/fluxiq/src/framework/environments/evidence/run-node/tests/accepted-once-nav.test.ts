import { describe, expect, it } from "vitest";
import { readClientGatewayActionResult } from "../../../../../client-gateway/service/index.ts";
import { receiptScreen } from "../../../tests/made-up-environment.ts";
import { busyKiosk, busyScreen, done, idOn, reads, savedOn } from "./busy-kiosk.ts";

const SLOW = 30_000;

describe("accepted_once resend landing after real view change", () => {
  it("accepts a retry when an earlier dispatched attempt actually changed the view and moved past the target", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const amount = idOn(await kiosk.open(), '"Amount"');
    let calls = 0;
    kiosk.answers(() => {
      calls += 1;
      if (calls === 1) {
        setTimeout(() => kiosk.client.sendView(receiptScreen()), 20);
        return {
          status: "answered",
          result: readClientGatewayActionResult({
            commandId: "cmd.1",
            status: "failed",
            failure: { category: "unexpected_state", code: "kiosk.navigating", retryable: true, effect: "ambiguous" }
          }).result
        };
      }
      return done();
    });
    const answer = await kiosk.run("kiosk.tap", { target: amount });
    expect(answer).toMatchObject({ resultCode: "kiosk.tap.done", effectApplied: true });
    expect(answer.resultCode).not.toBe("environment.node.changed");
    expect(kiosk.client.commands).toHaveLength(1);
  }, SLOW);

  it("still refuses with environment.node.changed when the target changed before any command was sent", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const amount = idOn(await kiosk.open(), '"Amount"');
    kiosk.client.sendView(busyScreen({ change: { "r-amount": reads({ value: "77.00" }) } }));
    const answer = await kiosk.run("kiosk.tap", { target: amount });
    expect(answer.resultCode).toBe("environment.node.changed");
    expect(answer.effectApplied).toBe(false);
    expect(kiosk.client.commands).toHaveLength(0);
  }, SLOW);

  it("accepts replay when an earlier dispatched attempt actually transitioned the view away from the target", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const target = savedOn(kiosk.context, "Amount");
    kiosk.answers(() => {
      setTimeout(() => kiosk.client.sendView(receiptScreen()), 20);
      return {
        status: "answered",
        result: readClientGatewayActionResult({
          commandId: "cmd.replay.1",
          status: "failed",
          error: "kiosk.action.failed",
          failure: { category: "unexpected_state", code: "kiosk.action.failed", retryable: true, effect: "ambiguous" }
        }).result
      };
    });
    const answer = await kiosk.replay("kiosk.tap", { target });
    expect(answer).toMatchObject({ resultCode: "core.replay.replayed", effectApplied: true });
    expect(kiosk.client.commands).toHaveLength(1);
  }, SLOW);

  it("accepts replay without double-acting when a filter/check transition changed the view while keeping the target node", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const target = savedOn(kiosk.context, "Amount");
    kiosk.answers(() => {
      setTimeout(() => kiosk.client.sendView(busyScreen({ seconds: 10 })), 20);
      return {
        status: "answered",
        result: readClientGatewayActionResult({
          commandId: "cmd.replay.2",
          status: "failed",
          error: "kiosk.action.failed",
          failure: { category: "unexpected_state", code: "kiosk.action.failed", retryable: true, effect: "ambiguous" }
        }).result
      };
    });
    const answer = await kiosk.replay("kiosk.tap", { target });
    expect(answer).toMatchObject({ resultCode: "core.replay.replayed", effectApplied: true });
    expect(kiosk.client.commands).toHaveLength(1);
  }, SLOW);

  it("still refuses replay with environment.target_not_found when the target vanished before dispatch", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const target = savedOn(kiosk.context, "Amount");
    kiosk.client.sendView(receiptScreen());
    const answer = await kiosk.replay("kiosk.tap", { target });
    expect(answer.resultCode).toBe("core.replay.failed");
    expect(answer.evidence).toMatchObject({ code: "environment.target_not_found" });
    expect(kiosk.client.commands).toHaveLength(0);
  }, SLOW);

  it("resolves live run via lateAnswer when an earlier dispatched attempt moved onto the last view where the control disappeared (Auction 0090)", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const amount = idOn(await kiosk.open(), '"Amount"');
    kiosk.answers(() => {
      setTimeout(() => kiosk.client.sendView(receiptScreen()), 20);
      return {
        status: "answered",
        result: readClientGatewayActionResult({
          commandId: "cmd.last-page.1",
          status: "failed",
          failure: { category: "unexpected_state", code: "kiosk.navigating", retryable: true, effect: "ambiguous" }
        }).result
      };
    });
    const answer = await kiosk.run("kiosk.tap", { target: amount });
    expect(answer.effectApplied).toBe(true);
    expect(answer.resultCode).not.toBe("environment.node.gone");
    expect(answer.resultCode).not.toBe("environment.target_not_found");
    expect(kiosk.client.commands).toHaveLength(1);
  }, SLOW);

  it("accepts replay when post-dispatch target_not_found (Next disappeared on last view) follows a real view transition, while refusing when the view stayed unmoved (Wave 6 Auction)", async () => {
    // Case A: Synchronous target_not_found failure returned after client already navigated to receiptScreen (last page).
    const moved = busyKiosk();
    moved.client.sendView(busyScreen());
    const target = savedOn(moved.context, "Amount");
    moved.answers(() => {
      moved.client.sendView(receiptScreen());
      return {
        status: "answered",
        result: readClientGatewayActionResult({
          commandId: "cmd.next.last-page",
          status: "failed",
          error: "web.target.not_found",
          failure: { category: "target_not_found", code: "web.target.not_found", retryable: false, effect: "unacted" }
        }).result
      };
    });
    const accepted = await moved.replay("kiosk.tap", { target });
    expect(accepted).toMatchObject({ resultCode: "core.replay.replayed", effectApplied: true });
    expect(moved.client.commands).toHaveLength(1);

    // Case B: Retryable target_not_found whose transitioned view lands right after -> target_ambiguous / missing on retry -> accepted via lateAnswer.
    const asyncMoved = busyKiosk();
    asyncMoved.client.sendView(busyScreen());
    const target2 = savedOn(asyncMoved.context, "Amount");
    asyncMoved.answers(() => {
      setTimeout(() => asyncMoved.client.sendView(receiptScreen()), 20);
      return {
        status: "answered",
        result: readClientGatewayActionResult({
          commandId: "cmd.next.last-page.async",
          status: "failed",
          error: "web.target.not_found",
          failure: { category: "target_not_found", code: "web.target.not_found", retryable: true, effect: "unacted" }
        }).result
      };
    });
    const asyncAccepted = await asyncMoved.replay("kiosk.tap", { target: target2 });
    expect(asyncAccepted).toMatchObject({ resultCode: "core.replay.replayed", effectApplied: true });
    expect(asyncMoved.client.commands).toHaveLength(1);

    // Case C: target_not_found with NO view transition must still fail cleanly.
    const stuck = busyKiosk();
    stuck.client.sendView(busyScreen());
    const target3 = savedOn(stuck.context, "Amount");
    stuck.answers(() => ({
      status: "answered",
      result: readClientGatewayActionResult({
        commandId: "cmd.next.stuck",
        status: "failed",
        error: "web.target.not_found",
        failure: { category: "target_not_found", code: "web.target.not_found", retryable: false, effect: "unacted" }
      }).result
    }));
    const rejected = await stuck.replay("kiosk.tap", { target: target3 });
    expect(rejected.resultCode).toBe("core.replay.failed");
    expect(rejected.effectApplied).toBe(false);
  }, SLOW);
});
