import { describe, expect, it } from "vitest";
import { readClientGatewayActionResult } from "../../../../../client-gateway/service/index.ts";
import { receiptScreen } from "../../../tests/made-up-environment.ts";
import { busyKiosk, busyScreen, done, idOn, reads } from "./busy-kiosk.ts";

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
});
