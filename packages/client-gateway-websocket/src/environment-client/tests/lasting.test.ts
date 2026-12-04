// Whether a command can make a lasting change is what Core sent with it. The
// client records that before acting and answers every later question from the
// record; its own definition of the action decides nothing, in either
// direction, and a command that does not say is refused before anything acts.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSocket } from "../../connection/tests/fake-socket.ts";
import { clientGatewayMemoryArea, type ClientGatewayStorageArea } from "../../storage-area/index.ts";
import { command, ready, sentOf, settle } from "./lane.ts";
import { payingKioskEnvironment } from "./paying-kiosk.ts";

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

const results = (socket: FakeSocket) => sentOf(socket, "client.action_result").map((message) => message.payload);

/** `kiosk.tap`, whose definition names no lasting change, left in flight by a client that stopped. */
async function leftInFlight(storage: ClientGatewayStorageArea, lasting: boolean): Promise<void> {
  const first = await ready({ storage, perform: () => new Promise(() => undefined) });
  command(first.socket(), "command.left", "kiosk.tap", { target: "r-start" }, lasting);
  await settle();
  await first.client.stop();
  FakeSocket.reset();
}

describe("a command sent as one that can last, of an action whose definition names no lasting change", () => {
  it("is reported as unknown when it was lost in flight", async () => {
    const storage = clientGatewayMemoryArea();
    await leftInFlight(storage, true);
    const second = await ready({ storage });
    expect(results(second.socket())).toMatchObject([{ commandId: "command.left", status: "unknown", payload: { status: "interrupted" }, failure: { retryable: false, effect: "ambiguous" } }]);
  });

  it("is reported as unknown when it comes again and its answer is no longer held", async () => {
    const storage = clientGatewayMemoryArea();
    const first = await ready({ storage });
    command(first.socket(), "command.a", "kiosk.tap", { target: "r-start" }, true);
    await settle();
    await first.client.stop();
    FakeSocket.reset();
    const second = await ready({ storage });
    // The copy that comes again says otherwise; what was recorded answers.
    command(second.socket(), "command.a", "kiosk.tap", { target: "r-start" }, false);
    await settle();
    expect(second.performed).toHaveLength(0);
    expect(results(second.socket())).toMatchObject([{ commandId: "command.a", status: "unknown", payload: { status: "answer_not_kept" }, failure: { retryable: false, effect: "ambiguous" } }]);
  });

  it("is answered as one that can last when Core asks what became of it", async () => {
    const storage = clientGatewayMemoryArea();
    const first = await ready({ storage });
    command(first.socket(), "command.b", "kiosk.tap", { target: "r-start" }, true);
    await settle();
    await first.client.stop();
    FakeSocket.reset();
    const second = await ready({ storage });
    second.socket().serverSays("server.reconcile_command", { commandId: "command.b", sessionId: "wire.1" });
    second.socket().serverSays("server.reconcile_command", { commandId: "command.before", sessionId: "wire.0", actionType: "kiosk.tap", parameters: {}, lasting: true });
    await settle();
    expect(sentOf(second.socket(), "client.reconcile_result").map((message) => message.payload)).toEqual([
      { commandId: "command.b", state: "unknown", lasting: true },
      { commandId: "command.before", state: "unknown", lasting: true }
    ]);
  });

  it("is not carried out when its record could not be kept", async () => {
    const area = clientGatewayMemoryArea();
    const full: ClientGatewayStorageArea = { get: area.get, remove: area.remove, set: async (items) => {
      if (Object.keys(items).some((key) => key.includes(".inFlight."))) throw new Error("storage full");
      await area.set(items);
    } };
    const lane = await ready({ storage: full });
    command(lane.socket(), "command.c", "kiosk.tap", { target: "r-start" }, true);
    await settle();
    expect(lane.performed).toHaveLength(0);
    expect(results(lane.socket())).toMatchObject([{ error: "environment_client.record_not_kept", failure: { retryable: true, effect: "unacted" } }]);
  });
});

describe("a command sent as one that cannot last, of an action whose definition names a lasting change", () => {
  it("is reported as a retryable failure that did nothing when it was lost in flight", async () => {
    const storage = clientGatewayMemoryArea();
    const first = await ready({ storage, perform: () => new Promise(() => undefined) }, { environment: payingKioskEnvironment });
    command(first.socket(), "command.d", "kiosk.pay", { target: "r-start" }, false);
    await settle();
    await first.client.stop();
    FakeSocket.reset();
    const second = await ready({ storage }, { environment: payingKioskEnvironment });
    expect(results(second.socket())).toMatchObject([{ commandId: "command.d", status: "failed", payload: { status: "interrupted" }, failure: { retryable: true, effect: "unacted" } }]);
  });
});

describe("a command that does not say whether its act can last", () => {
  it.each([["absent", {}], ["a word", { lasting: "no" }]])("is refused before anything acts, and refused again when it comes again: %s", async (_name, said) => {
    const lane = await ready();
    for (let sent = 0; sent < 2; sent += 1) {
      lane.socket().serverSays("server.execute_action", { commandId: "command.e", actionType: "kiosk.tap", parameters: { target: "r-start" }, ...(said as { lasting?: never }) });
      await settle();
    }
    expect(lane.performed).toHaveLength(0);
    const refused = { commandId: "command.e", status: "failed", error: "environment_client.lasting_missing", failure: { retryable: false, effect: "unacted" } };
    expect(results(lane.socket())).toMatchObject([refused, refused]);
  });
});

describe("what a client says of an act that failed", () => {
  it("states that nothing was done for what it refused before acting, and for what its host says did nothing", async () => {
    const lane = await ready({ perform: () => ({ status: "failed", acted: false, error: "kiosk.missing" }) });
    command(lane.socket(), "command.f1", "kiosk.teleport", {}, true);
    command(lane.socket(), "command.f2", "kiosk.type", { target: "r-pin" }, true);
    command(lane.socket(), "command.f3", "kiosk.tap", { target: "r-start" }, true);
    await settle();
    const byId = new Map(results(lane.socket()).map((payload) => [payload.commandId, payload]));
    expect(byId.get("command.f1")).toMatchObject({ error: "environment.unknown_action", failure: { retryable: false, effect: "unacted" } });
    expect(byId.get("command.f2")).toMatchObject({ error: "environment_client.invalid_params", failure: { retryable: false, effect: "unacted" } });
    expect(byId.get("command.f3")).toMatchObject({ status: "failed", error: "kiosk.missing", failure: { retryable: true, effect: "unacted" } });
  });

  it("states nothing for an act that failed while it was being carried out", async () => {
    const perform = (_action: string, refs: Readonly<Record<string, string>>) => {
      if (refs.target === "r-start") throw new Error("It broke.");
      return { status: "failed" as const, error: "kiosk.declined" };
    };
    const lane = await ready({ perform });
    command(lane.socket(), "command.g1", "kiosk.tap", { target: "r-start" }, true);
    command(lane.socket(), "command.g2", "kiosk.tap", { target: "r-other" }, true);
    await settle();
    expect(results(lane.socket())).toHaveLength(2);
    for (const result of results(lane.socket())) expect(result).not.toHaveProperty("failure");
  });
});
