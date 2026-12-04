// An environment client never names a secret in a result's own words: a value a screen it captured marks secret, or
// what a person gave as a secret input. Only the span that repeats one is replaced; everything else it says, and
// everything an act captured, leaves as it is.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FakeSocket } from "../../connection/tests/fake-socket.ts";
import { ticketsScreen } from "../../tests/environment-fixture.ts";
import { command, ready, sentOf, settle } from "./lane.ts";

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

/** A screen whose list carries an account number the kiosk keeps but never marks secret: it is not shown to the model, and is no secret. */
const accountScreen: EnvironmentView = {
  settled: true,
  nodes: [{ ref: "r-list", attributes: { role: "list", text: "Tickets", pin: "7788" }, actions: ["read"] }]
};

describe("createEnvironmentClient result text", () => {
  it("replaces the span of a message and an error that repeats a secret it captured, and sends what it read whole", async () => {
    const data = { note: "PIN 4321", ok: "fine", list: ["code 4321", 4321, "kept"], "at 4321": true };
    const lane = await ready({ capture: () => ticketsScreen, perform: () => ({ status: "failed", message: "PIN 4321 rejected", error: "rejected 4,321", data }) });
    command(lane.socket(), "command.1", "kiosk.read", {});
    await settle();
    expect(sentOf(lane.socket(), "client.action_result")[0]!.payload).toMatchObject({ status: "failed", message: "PIN [withheld] rejected", error: "rejected [withheld]", payload: { data } });
  });

  it("sends rows whole, whatever they repeat of the screen's refs, its unshown attributes and its secrets", async () => {
    const screen: EnvironmentView = { settled: true, nodes: [{ ref: "r-1", attributes: { role: "list", text: "Tickets", pin: "4" }, actions: ["read"], secret: ["pin"] }, ...accountScreen.nodes] };
    const rows = [{ name: "Harbour tour", seats: 4, price: "7788" }, { name: "r-1", seats: 4, price: "4 left" }];
    const lane = await ready({ capture: () => screen, perform: () => ({ data: rows }) });
    command(lane.socket(), "command.2", "kiosk.read", {});
    await settle();
    expect(sentOf(lane.socket(), "client.action_result")[0]!.payload).toMatchObject({ status: "succeeded", payload: { data: rows } });
  });

  it("leaves what its environment only does not show the model, and every ordinary word, as it was said", async () => {
    const said = ["account 7788 is locked", "Timed out after 30s on 3 retries; Tickets list"];
    const replies = [...said];
    const lane = await ready({ capture: () => accountScreen, perform: () => ({ status: "failed", message: replies.shift()! }) });
    for (const [at, words] of said.entries()) {
      command(lane.socket(), `command.3.${at}`, "kiosk.read", {});
      await settle();
      expect(sentOf(lane.socket(), "client.action_result")[at]!.payload.message).toBe(words);
    }
  });

  it("replaces what a person gave a control that keeps a secret, and nothing given another", async () => {
    const lane = await ready({ capture: () => ticketsScreen, perform: (_name, refs, params) => ({ status: "failed", message: `${String(params.text)} refused at ${refs.target}` }) });
    for (const [target, words] of [["r-pin", "[withheld] refused at r-pin"], ["r-list", "open-9137 refused at r-list"]] as const) {
      command(lane.socket(), `command.4.${target}`, "kiosk.type", { target, text: "open-9137" });
      await settle();
      expect(sentOf(lane.socket(), "client.action_result").at(-1)!.payload.message).toBe(words);
    }
  });

  it("screens a thrown failure the same way", async () => {
    const lane = await ready({ capture: () => ticketsScreen, perform: () => { throw new Error("PIN 4321 rejected"); } });
    command(lane.socket(), "command.5", "kiosk.read", {});
    await settle();
    expect(sentOf(lane.socket(), "client.action_result")[0]!.payload).toMatchObject({ status: "failed", message: "PIN [withheld] rejected" });
  });
});
