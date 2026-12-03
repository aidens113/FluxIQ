// A call's wait ends on what the client reports, and only then or when Core's
// policy says to try anyway: a screen that stands as the call needs it for a
// moment within the wait is met.

import { describe, expect, it } from "vitest";
import { kioskContext } from "../../../tests/kiosk-context.ts";
import { environmentRetryWait } from "../retries/index.ts";
import { busyKiosk, busyScreen, done, idOn } from "./busy-kiosk.ts";

const A_MINUTE = 60_000;
const soon = <Value>(value: Promise<Value>): Promise<Value | "still waiting"> => Promise.race([value, new Promise<"still waiting">((resolve) => setTimeout(() => resolve("still waiting"), 500))]);

describe("a call's wait", () => {
  it("ends when the client reports the screen it waits for, not when the policy's time is up", async () => {
    const { store, client } = kioskContext();
    const settled = (): boolean => store.latest("session.kiosk")?.settled === true;
    client.sendView(busyScreen({ settled: false }));
    let over = false;
    const wait = environmentRetryWait(store, settled, A_MINUTE).then(() => { over = true; });
    client.sendView(busyScreen({ settled: false, seconds: 59 }));
    await Promise.resolve();
    expect(over).toBe(false);
    client.sendView(busyScreen({ seconds: 58 }));
    expect(await soon(wait)).toBeUndefined();
  });

  it("ends at once where the screen already stands so, or the call is cancelled, and at the policy's time with nothing to wait for", async () => {
    const { store } = kioskContext();
    expect(await soon(environmentRetryWait(store, () => true, A_MINUTE))).toBeUndefined();
    const stop = new AbortController();
    const cancelled = environmentRetryWait(store, () => false, A_MINUTE, stop.signal);
    stop.abort();
    expect(await soon(cancelled)).toBeUndefined();
    expect(await soon(environmentRetryWait(store, undefined, 1))).toBeUndefined();
    expect(await soon(environmentRetryWait(store, () => false, A_MINUTE))).toBe("still waiting");
  });

  it("meets a screen that settles only for a moment", async () => {
    const kiosk = busyKiosk();
    kiosk.client.sendView(busyScreen());
    const amount = idOn(await kiosk.open(), '"Amount"');
    kiosk.client.sendView(busyScreen({ settled: false }));
    setTimeout(() => kiosk.client.sendView(busyScreen({ seconds: 59 })), 20);
    setTimeout(() => kiosk.client.sendView(busyScreen({ seconds: 58, settled: false })), 80);
    kiosk.answers(() => done());
    expect(await kiosk.run("kiosk.tap", { target: amount })).toMatchObject({ resultCode: "kiosk.tap.done", effectApplied: true });
    expect(kiosk.client.commands).toHaveLength(1);
  }, 20_000);
});
