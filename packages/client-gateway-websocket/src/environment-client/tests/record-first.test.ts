// The environment client carries out an act that can last only once its
// record is kept; otherwise it answers the command as a retryable failure that
// did nothing. An act that cannot last still runs. It acknowledges each
// retirement and declaration it applies (`client.commands_forgotten`), after
// any result still queued, and applies a declaration only for the session the
// message came on.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSocket } from "../../connection/tests/fake-socket.ts";
import { clientGatewayMemoryArea, type ClientGatewayStorageArea } from "../../storage-area/index.ts";
import { command, ready, sentOf, serverSaysOn, settle, TOKEN } from "./lane.ts";
import { payingKioskEnvironment } from "./paying-kiosk.ts";

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

const PREFIX = "fluxiq.environment.kiosk-1.";

/** Storage that cannot keep an in-flight record. */
function storageWithoutInFlightRecords(): ClientGatewayStorageArea {
  const area = clientGatewayMemoryArea();
  return {
    get: area.get,
    remove: area.remove,
    set: async (items) => {
      if (Object.keys(items).some((key) => key.startsWith(`${PREFIX}inFlight.`))) throw new Error("storage full");
      await area.set(items);
    }
  };
}

async function keys(area: ClientGatewayStorageArea): Promise<string[]> {
  return Object.keys(await area.get(null)).sort();
}

describe("createEnvironmentClient keeps a command's record before it acts", () => {
  it("refuses an act that can last when its record could not be kept, answering a retryable failure that did nothing", async () => {
    const lane = await ready({ storage: storageWithoutInFlightRecords() }, { environment: payingKioskEnvironment });
    command(lane.socket(), "command.pay.r1", "kiosk.pay", { target: "r-start" }, true);
    await settle();
    expect(lane.performed).toHaveLength(0);
    expect(sentOf(lane.socket(), "client.action_result").map((message) => message.payload)).toMatchObject([{
      commandId: "command.pay.r1",
      status: "failed",
      error: "environment_client.record_not_kept",
      failure: { code: "environment_client.record_not_kept", retryable: true, effect: "unacted" }
    }]);
    expect(lane.errors.some((message) => message.includes("storage full")), "the host hears why").toBe(true);
  });

  it("still carries out an act that cannot last when its record could not be kept", async () => {
    const lane = await ready({ storage: storageWithoutInFlightRecords() });
    command(lane.socket(), "command.tap.r1", "kiosk.tap", { target: "r-start" });
    await settle();
    expect(lane.performed).toHaveLength(1);
    expect(sentOf(lane.socket(), "client.action_result")[0]!.payload).toMatchObject({ commandId: "command.tap.r1", status: "succeeded" });
  });
});

describe("createEnvironmentClient acknowledges what it applied", () => {
  it("acknowledges a retirement, naming a retired command still running here", async () => {
    let finish: (() => void) | undefined;
    const lane = await ready({ perform: (action) => (action === "tap" ? {} : new Promise((resolve) => { finish = () => resolve({}); })) }, { environment: payingKioskEnvironment });
    command(lane.socket(), "command.ack.1", "kiosk.tap", { target: "r-start" });
    await settle();
    command(lane.socket(), "command.ack.2", "kiosk.pay", { target: "r-start" }, true);
    await settle();
    lane.socket().serverSays("server.retire_commands", { commandIds: ["command.ack.1", "command.ack.2"] });
    await settle();
    expect(sentOf(lane.socket(), "client.commands_forgotten").map((message) => message.payload)).toEqual([{ retired: ["command.ack.1", "command.ack.2"], reporting: ["command.ack.2"] }]);
    finish!();
    await settle();
  });

  it("sends the acknowledgement after a result still queued from before, naming that command", async () => {
    let finish: (() => void) | undefined;
    const lane = await ready({ perform: () => new Promise((resolve) => { finish = () => resolve({}); }) });
    command(lane.socket(), "command.q1", "kiosk.tap", { target: "r-start" });
    await settle();
    // The socket drops while the act runs, so its result is queued.
    lane.socket().drop();
    await settle();
    finish!();
    await settle();
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    const socket = FakeSocket.latest();
    // The new session's first flush cannot send the result, so it is still queued when Core declares.
    socket.refusedTypes.add("client.action_result");
    socket.serverSays("server.session_ready", { sessionId: "wire.2", token: TOKEN });
    await settle();
    socket.refusedTypes.clear();
    expect(sentOf(socket, "client.action_result")).toEqual([]);

    serverSaysOn(socket, "wire.2", "server.outstanding_commands", { sessionId: "wire.2", commands: [] });
    await settle();
    const order = socket.sentTypes().filter((type) => type === "client.action_result" || type === "client.commands_forgotten");
    expect(order).toEqual(["client.action_result", "client.commands_forgotten"]);
    expect(sentOf(socket, "client.action_result")[0]!.payload).toMatchObject({ commandId: "command.q1", status: "succeeded" });
    expect(sentOf(socket, "client.commands_forgotten").map((message) => message.payload)).toEqual([{ declarationSessionId: "wire.2", reporting: ["command.q1"] }]);
  });

  it("acknowledges a declaration on the session it holds", async () => {
    const lane = await ready();
    lane.socket().serverSays("server.outstanding_commands", { sessionId: "wire.1", commands: [] });
    await settle();
    expect(sentOf(lane.socket(), "client.commands_forgotten").map((message) => message.payload)).toEqual([{ declarationSessionId: "wire.1", reporting: [] }]);
  });
});

describe("createEnvironmentClient applies a declaration only for the session it came on", () => {
  it("ignores a declaration whose session differs from the one its message came on", async () => {
    const storage = clientGatewayMemoryArea();
    const lane = await ready({ storage });
    command(lane.socket(), "command.d1", "kiosk.tap", { target: "r-start" });
    await settle();
    const kept = await keys(storage);
    serverSaysOn(lane.socket(), "wire.1", "server.outstanding_commands", { sessionId: "wire.9", commands: [] });
    await settle();
    expect(await keys(storage)).toEqual(kept);
    expect(sentOf(lane.socket(), "client.commands_forgotten")).toEqual([]);
  });

  it("ignores a declaration naming a session other than the one it holds when the message names none", async () => {
    const storage = clientGatewayMemoryArea();
    const lane = await ready({ storage });
    command(lane.socket(), "command.d2", "kiosk.tap", { target: "r-start" });
    await settle();
    const kept = await keys(storage);
    lane.socket().serverSays("server.outstanding_commands", { sessionId: "wire.9", commands: [] });
    await settle();
    expect(await keys(storage), "nothing forgotten, and no session recorded for wire.9").toEqual(kept);
    lane.socket().serverSays("server.reconcile_command", { commandId: "command.d2", sessionId: "wire.1" });
    await settle();
    expect(sentOf(lane.socket(), "client.reconcile_result")[0]!.payload).toMatchObject({ commandId: "command.d2", state: "landed" });
  });

  it("applies a declaration whose session matches the one its message came on", async () => {
    const storage = clientGatewayMemoryArea();
    const lane = await ready({ storage });
    serverSaysOn(lane.socket(), "wire.1", "server.outstanding_commands", { sessionId: "wire.1", commands: [] });
    await settle();
    expect(sentOf(lane.socket(), "client.commands_forgotten").map((message) => message.payload)).toEqual([{ declarationSessionId: "wire.1", reporting: [] }]);
  });
});
