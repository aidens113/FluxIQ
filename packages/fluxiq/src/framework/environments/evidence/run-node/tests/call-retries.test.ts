// Every environment call runs under Core's one retry rule: waited out on what
// the client reports, tried again on what it says is for now, and never again on
// what waiting cannot change.

import { describe, expect, it } from "vitest";
import type { EnvironmentClientOutcome } from "../../../client/index.ts";
import { busyKiosk, busyScreen, done, idOn, reads, savedOn } from "./busy-kiosk.ts";

const SLOW = 20_000;
const refusedForNow: () => EnvironmentClientOutcome = () => ({ status: "answered", result: { commandId: "command", status: "failed", error: "kiosk.busy", failure: { category: "unexpected_state", code: "kiosk.busy", retryable: true, effect: "unacted", transient: true } } });
const refusedForGood: () => EnvironmentClientOutcome = () => ({ status: "answered", result: { commandId: "command", status: "failed", error: "kiosk.closed", failure: { category: "unexpected_state", code: "kiosk.closed", retryable: false, effect: "unacted" } } });

describe("an environment call's retries", () => {
  it("waits for an unsettled screen to settle and then acts once", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const send = idOn(await kiosk.open(), '"Amount"');
    kiosk.client.sendView(busyScreen({ settled: false }));
    setTimeout(() => kiosk.client.sendView(busyScreen()), 30);
    const answer = await kiosk.run("kiosk.tap", { target: send });
    expect(answer.resultCode).toBe("kiosk.tap.done");
    expect(kiosk.client.commands).toHaveLength(1);
  }, SLOW);

  it("waits for a control to offer the action", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const amount = idOn(await kiosk.open(), '"Amount"');
    kiosk.client.sendView(busyScreen({ change: { "r-amount": (node) => ({ ...node, actions: ["type"] }) } }));
    setTimeout(() => kiosk.client.sendView(busyScreen()), 30);
    const answer = await kiosk.run("kiosk.tap", { target: amount });
    expect(kiosk.client.commands.map(({ actionType }) => actionType)).toEqual(["kiosk.tap"]);
    expect(answer.resultCode).toBe("kiosk.tap.done");
  }, SLOW);

  it("says the screen never settled, with nothing sent, when it does not", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const amount = idOn(await kiosk.open(), '"Amount"');
    kiosk.client.sendView(busyScreen({ settled: false }));
    const answer = await kiosk.run("kiosk.tap", { target: amount });
    expect(answer).toMatchObject({ resultCode: "environment.view_not_settled", effectApplied: false, failure: { transient: true, effect: "unacted", retryable: true }, evidence: { settled: false, view: expect.stringContaining('"Amount"') } });
    expect(kiosk.client.commands).toEqual([]);
  }, SLOW);

  it("tries again what the client refused for now, live and replayed", async () => {
    const live = busyKiosk();
    live.client.sendView(busyScreen());
    const amount = idOn(await live.open(), '"Amount"');
    live.answers(refusedForNow, () => done());
    expect(await live.run("kiosk.tap", { target: amount })).toMatchObject({ resultCode: "kiosk.tap.done", effectApplied: true });
    expect(live.client.commands).toHaveLength(2);

    const replayed = busyKiosk();
    replayed.client.sendView(busyScreen());
    replayed.answers(refusedForNow, () => done());
    expect(await replayed.replay("kiosk.tap", { target: savedOn(replayed.context, "Amount") })).toMatchObject({ resultCode: "core.replay.replayed", effectApplied: true });
    expect(replayed.client.commands).toHaveLength(2);
  }, SLOW);

  it("asks a lasting act's permission once and makes it again only where the client says nothing was done", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const pay = idOn(await kiosk.open(), '"Pay"');
    kiosk.answers(refusedForNow, () => done());
    expect(await kiosk.run("kiosk.pay", { target: pay, amount: 12.5 })).toMatchObject({ resultCode: "kiosk.pay.done" });
    expect(kiosk.client.commands).toHaveLength(2);
    expect(kiosk.asked).toEqual([["move_money"]]);
  }, SLOW);

  it("does not repeat a refusal that cannot change, nor a target that changed", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const amount = idOn(await kiosk.open(), '"Amount"');
    kiosk.answers(refusedForGood);
    const before = Date.now();
    expect(await kiosk.run("kiosk.tap", { target: amount })).toMatchObject({ resultCode: "kiosk.tap.failed", evidence: { code: "kiosk.closed" } });
    expect(kiosk.client.commands).toHaveLength(1);
    kiosk.client.sendView(busyScreen({ change: { "r-amount": reads({ value: "99.00" }) } }));
    expect((await kiosk.run("kiosk.tap", { target: amount })).resultCode).toBe("environment.node.changed");
    expect((await kiosk.run("kiosk.tap", { target: "n-nothing" })).resultCode).toBe("environment.node.unknown");
    expect(kiosk.client.commands).toHaveLength(1);
    expect(Date.now() - before).toBeLessThan(250);
  }, SLOW);

  it("finds a replayed step's target once it is there", async () => {
    const kiosk = busyKiosk();
    const without = { "r-amount": () => undefined };
    kiosk.client.sendView(busyScreen({ change: without }));
    setTimeout(() => kiosk.client.sendView(busyScreen()), 30);
    expect((await kiosk.replay("kiosk.tap", { target: savedOn(kiosk.context, "Amount") })).resultCode).toBe("core.replay.replayed");
    expect(kiosk.client.commands).toHaveLength(1);
  }, SLOW);
});
