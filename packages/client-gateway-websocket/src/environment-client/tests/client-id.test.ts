import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSocket } from "../../connection/tests/fake-socket.ts";
import { kioskEnvironment, welcomeScreen } from "../../tests/environment-fixture.ts";
import { createEnvironmentClient, EnvironmentClientError, type EnvironmentClientOptions } from "../index.ts";
import { ready, sentOf, settle } from "./lane.ts";

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

const create = (clientId: unknown): unknown => createEnvironmentClient(kioskEnvironment, {
  connection: { url: "wss://gateway.test/client" },
  capture: () => welcomeScreen,
  perform: () => ({}),
  WebSocketImpl: FakeSocket,
  ...(clientId === undefined ? {} : { clientId })
} as unknown as EnvironmentClientOptions);

describe("createEnvironmentClient clientId", () => {
  it.each([
    ["missing", undefined],
    ["blank", "   "],
    ["empty", ""],
    ["padded", " kiosk-1"],
    ["not a string", 7],
    ["too long", "k".repeat(129)],
    ["holding a control character", "kiosk\n1"]
  ])("refuses a clientId that is %s, saying what it is for", (_name, value) => {
    expect(() => create(value)).toThrow(EnvironmentClientError);
    expect(() => create(value)).toThrow("stable name for this installation");
  });

  it("never shows the refused value", () => {
    expect(() => create("  secret-looking-value  ")).not.toThrow("secret-looking-value");
  });

  it("says the same clientId in every hello, so a reconnect keeps its approval", async () => {
    const lane = await ready({ clientId: "kiosk-lobby" });
    lane.socket().drop();
    await settle();
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    const hellos = FakeSocket.created.flatMap((socket) => sentOf(socket, "client.hello"));
    expect(hellos).toHaveLength(2);
    expect(hellos.map((hello) => hello.payload.clientId)).toEqual(["kiosk-lobby", "kiosk-lobby"]);
  });
});
