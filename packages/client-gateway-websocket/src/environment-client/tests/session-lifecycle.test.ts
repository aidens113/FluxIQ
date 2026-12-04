// The environment client vouches only as far back as its own records, and
// forgets what Core will never ask about: it records each session it holds in
// its storage, ends it when the socket goes, tags every command with the
// session it came on, and applies Core's declaration
// (`server.outstanding_commands`) when a session becomes ready.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSocket } from "../../connection/tests/fake-socket.ts";
import { clientGatewayMemoryArea, type ClientGatewayStorageArea } from "../../storage-area/index.ts";
import { command, ready, sentOf, settle, TOKEN, type Lane } from "./lane.ts";
import { payingKioskEnvironment } from "./paying-kiosk.ts";

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

const PREFIX = "fluxiq.environment.kiosk.";

/** Session storage as a browser has it: outlives the background worker, emptied when the browser closes. Older hosts marked it as outliving the client. */
function browserSessionStorage(): ClientGatewayStorageArea {
  return Object.assign(clientGatewayMemoryArea(), { durable: true });
}

async function keys(area: ClientGatewayStorageArea): Promise<string[]> {
  return Object.keys(await area.get(null)).sort();
}

async function reconnect(lane: Lane, sessionId: string): Promise<FakeSocket> {
  lane.socket().drop();
  await settle();
  await vi.advanceTimersByTimeAsync(1_000);
  await settle();
  FakeSocket.latest().serverSays("server.session_ready", { sessionId, token: TOKEN });
  await settle();
  return FakeSocket.latest();
}

describe("createEnvironmentClient session lifecycle", () => {
  it("after a browser restart empties its storage, answers unknown and lasting, never not_seen, for a lasting act sent on the earlier session", async () => {
    const first = await ready({ storage: browserSessionStorage() }, { environment: payingKioskEnvironment });
    command(first.socket(), "command.pay.1", "kiosk.pay", { target: "r-start" }, true);
    await settle();
    await first.client.stop();
    FakeSocket.reset();

    const second = await ready({ storage: browserSessionStorage() }, { environment: payingKioskEnvironment, sessionId: "wire.2" });
    second.socket().serverSays("server.reconcile_command", { commandId: "command.pay.1", sessionId: "wire.1", actionType: "kiosk.pay", parameters: { target: "r-start" }, lasting: true });
    await settle();
    expect(sentOf(second.socket(), "client.reconcile_result")[0]!.payload).toEqual({ commandId: "command.pay.1", state: "unknown", lasting: true });
  });

  it("after a worker restart, answers not_seen for a command on a session its storage recorded and holds no mark for", async () => {
    const storage = clientGatewayMemoryArea();
    const first = await ready({ storage });
    await first.client.stop();
    FakeSocket.reset();
    const second = await ready({ storage }, { sessionId: "wire.2" });
    second.socket().serverSays("server.reconcile_command", { commandId: "command.unheard", sessionId: "wire.1" });
    await settle();
    expect(sentOf(second.socket(), "client.reconcile_result")[0]!.payload).toEqual({ commandId: "command.unheard", state: "not_seen" });
  });

  it("records the session it holds and tags each command with it", async () => {
    const storage = clientGatewayMemoryArea();
    const lane = await ready({ storage });
    command(lane.socket(), "command.t1", "kiosk.tap", { target: "r-start" });
    await settle();
    const items = await storage.get(null);
    expect(Object.keys(items).sort()).toEqual([`${PREFIX}commandSeen.command.t1`, `${PREFIX}sessionHeld.wire.1`]);
    expect(items[`${PREFIX}commandSeen.command.t1`]).toMatchObject({ committing: false, sessionId: "wire.1" });
  });

  it("after a Core restart, a declaration naming nothing forgets what an earlier worker kept: the id and its session", async () => {
    const storage = clientGatewayMemoryArea();
    const first = await ready({ storage });
    command(first.socket(), "command.t2", "kiosk.tap", { target: "r-start" });
    await settle();
    await first.client.stop();
    FakeSocket.reset();

    const second = await ready({ storage }, { sessionId: "wire.2" });
    second.socket().serverSays("server.outstanding_commands", { sessionId: "wire.2", commands: [] });
    await settle();
    expect(await keys(storage)).toEqual([`${PREFIX}sessionHeld.wire.2`]);
    second.socket().serverSays("server.reconcile_command", { commandId: "command.t2", sessionId: "wire.1", actionType: "kiosk.tap", parameters: { target: "r-start" }, lasting: false });
    await settle();
    expect(sentOf(second.socket(), "client.reconcile_result")[0]!.payload).toEqual({ commandId: "command.t2", state: "unknown", lasting: false });
  });

  it("ends the session the socket held when it drops, so the next session's declaration forgets what came on it, its kept answer included", async () => {
    const storage = clientGatewayMemoryArea();
    const lane = await ready({ storage });
    command(lane.socket(), "command.t3", "kiosk.tap", { target: "r-start" });
    command(lane.socket(), "command.t4", "kiosk.tap", { target: "r-start" });
    await settle();
    const socket = await reconnect(lane, "wire.2");
    socket.serverSays("server.outstanding_commands", { sessionId: "wire.2", commands: [{ commandId: "command.t4", sessionId: "wire.1" }] });
    await settle();
    expect(await keys(storage)).toEqual([`${PREFIX}commandSeen.command.t4`, `${PREFIX}sessionHeld.wire.1`, `${PREFIX}sessionHeld.wire.2`]);
    socket.serverSays("server.reconcile_command", { commandId: "command.t3", sessionId: "wire.1" });
    socket.serverSays("server.reconcile_command", { commandId: "command.t4", sessionId: "wire.1" });
    await settle();
    const answers = Object.fromEntries(sentOf(socket, "client.reconcile_result").map((message) => [message.payload.commandId, message.payload.state]));
    expect(answers).toEqual({ "command.t3": "not_seen", "command.t4": "landed" });
  });

  it("never forgets a command received on the declaring session", async () => {
    const storage = clientGatewayMemoryArea();
    const lane = await ready({ storage }, { sessionId: "wire.7" });
    command(lane.socket(), "command.t5", "kiosk.tap", { target: "r-start" });
    lane.socket().serverSays("server.outstanding_commands", { sessionId: "wire.7", commands: [] });
    await settle();
    expect(await keys(storage)).toEqual([`${PREFIX}commandSeen.command.t5`, `${PREFIX}sessionHeld.wire.7`]);
    lane.socket().serverSays("server.reconcile_command", { commandId: "command.t5", sessionId: "wire.7" });
    await settle();
    expect(sentOf(lane.socket(), "client.reconcile_result")[0]!.payload).toMatchObject({ commandId: "command.t5", state: "landed" });
  });
});
