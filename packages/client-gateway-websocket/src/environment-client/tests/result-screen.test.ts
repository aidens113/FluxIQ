// An environment client never names a value the model is not shown in a result's words: a secret value it captured,
// or the value of an attribute its environment does not show to the model. Its message, its error and every string
// in its data are screened whole before they leave, against the values in the screens it holds.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENVIRONMENT_TEXT_WITHHELD_SENTENCE, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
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

/** A screen whose list carries an account number the kiosk keeps but never marks secret: it is still not shown to the model. */
const accountScreen: EnvironmentView = {
  settled: true,
  nodes: [{ ref: "r-list", attributes: { role: "list", text: "Tickets", pin: "7788" }, actions: ["read"] }]
};

const WITHHELD = `${ENVIRONMENT_TEXT_WITHHELD_SENTENCE} (environment_client.text_withheld)`;

describe("createEnvironmentClient result text", () => {
  it("withholds a message, an error and every data string that repeats a secret value it captured", async () => {
    const lane = await ready({
      capture: () => ticketsScreen,
      perform: () => ({ status: "failed", message: "PIN 4321 rejected", error: "rejected 4,321", data: { note: "PIN 4321", ok: "fine", list: ["code 4321", 4321, "kept"] } })
    });
    command(lane.socket(), "command.1", "kiosk.read", {});
    await settle();
    const result = sentOf(lane.socket(), "client.action_result")[0]!.payload;
    expect(JSON.stringify(result)).not.toMatch(/4321|4,321/u);
    expect(result).toMatchObject({ status: "failed", message: WITHHELD, error: WITHHELD, payload: { data: { note: WITHHELD, ok: "fine", list: [WITHHELD, WITHHELD, "kept"] } } });
  });

  it("withholds text that repeats a value its environment does not show the model, and leaves other text whole", async () => {
    const replies = [{ message: "account 7788 is locked" }, { message: "Timed out after 30s on 3 retries; Tickets list" }];
    const lane = await ready({ capture: () => accountScreen, perform: () => ({ status: "failed", ...replies.shift()! }) });
    command(lane.socket(), "command.2", "kiosk.read", {});
    await settle();
    command(lane.socket(), "command.3", "kiosk.read", {});
    await settle();
    expect(sentOf(lane.socket(), "client.action_result").map((message) => message.payload.message)).toEqual([WITHHELD, "Timed out after 30s on 3 retries; Tickets list"]);
  });

  it("screens a thrown failure the same way", async () => {
    const lane = await ready({ capture: () => ticketsScreen, perform: () => { throw new Error("PIN 4321 rejected"); } });
    command(lane.socket(), "command.4", "kiosk.read", {});
    await settle();
    expect(sentOf(lane.socket(), "client.action_result")[0]!.payload).toMatchObject({ status: "failed", message: WITHHELD });
  });
});
