import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSocket } from "../../connection/tests/fake-socket.ts";
import { clientGatewayMemoryArea, type ClientGatewayStorageArea } from "../../storage-area/index.ts";
import { command, ready, sentOf, settle, TOKEN, type Lane } from "./lane.ts";

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

/** One memory area shared by two clients, marked as outliving them: what a host's file or session storage is to a restarted client. */
function lastingStorage(): ClientGatewayStorageArea {
  return { ...clientGatewayMemoryArea(), durable: true };
}

describe("createEnvironmentClient command reconciliation", () => {
  async function reconnect(lane: Lane, sessionId: string): Promise<FakeSocket> {
    lane.socket().drop();
    await settle();
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    FakeSocket.latest().serverSays("server.session_ready", { sessionId, token: TOKEN });
    await settle();
    return FakeSocket.latest();
  }

  it("answers a command id repeated after a reconnect from its first answer, and acts once", async () => {
    const lane = await ready();
    command(lane.socket(), "command.40", "kiosk.tap", { target: "r-start" });
    await settle();
    const first = sentOf(lane.socket(), "client.action_result")[0]!.payload;
    const socket = await reconnect(lane, "wire.2");
    command(socket, "command.40", "kiosk.tap", { target: "r-start" });
    await settle();
    expect(lane.performed).toHaveLength(1);
    expect(sentOf(socket, "client.action_result").map((message) => message.payload)).toEqual([first]);
  });

  it("answers a command id repeated after stop and start from its first answer, and acts once", async () => {
    const lane = await ready();
    command(lane.socket(), "command.41", "kiosk.tap", { target: "r-start" });
    await settle();
    await lane.client.stop();
    const starting = lane.client.start();
    await settle();
    await starting;
    FakeSocket.latest().serverSays("server.session_ready", { sessionId: "wire.3", token: TOKEN });
    await settle();
    command(FakeSocket.latest(), "command.41", "kiosk.tap", { target: "r-start" });
    await settle();
    expect(lane.performed).toHaveLength(1);
    expect(sentOf(FakeSocket.latest(), "client.action_result")[0]!.payload).toMatchObject({ commandId: "command.41", status: "succeeded" });
  });

  it("says it answers Core's reconcile question in its hello", async () => {
    const lane = await ready();
    const hello = sentOf(lane.socket(), "client.hello")[0]!.payload as { capabilities: Array<{ metadata?: Record<string, unknown> }> };
    expect(hello.capabilities[0]!.metadata).toEqual({ answersReconcile: true });
  });

  it("answers Core's reconcile question from what it kept, never by acting", async () => {
    const lane = await ready();
    command(lane.socket(), "command.42", "kiosk.tap", { target: "r-start" });
    await settle();
    const socket = await reconnect(lane, "wire.4");
    socket.serverSays("server.reconcile_command", { commandId: "command.42", sessionId: "wire.1" });
    socket.serverSays("server.reconcile_command", { commandId: "command.never", sessionId: "wire.4" });
    await settle();
    const answers = sentOf(socket, "client.reconcile_result").map((message) => message.payload);
    expect(answers[0]).toMatchObject({ commandId: "command.42", state: "landed", result: { commandId: "command.42", status: "succeeded" } });
    expect(answers[1]).toEqual({ commandId: "command.never", state: "not_seen" });
    expect(lane.performed).toHaveLength(1);
  });

  it("refuses a late copy of a command it answered not_seen, without acting", async () => {
    const lane = await ready();
    lane.socket().serverSays("server.reconcile_command", { commandId: "command.43", sessionId: "wire.1" });
    await settle();
    command(lane.socket(), "command.43", "kiosk.tap", { target: "r-start" });
    await settle();
    expect(lane.performed).toHaveLength(0);
    expect(sentOf(lane.socket(), "client.action_result")[0]!.payload).toMatchObject({ commandId: "command.43", status: "failed", error: "environment_client.not_seen", payload: { status: "not_seen" } });
  });

  it("answers running while the command is still being carried out", async () => {
    let finish: (() => void) | undefined;
    const lane = await ready({ perform: () => new Promise((resolve) => { finish = () => resolve({}); }) });
    command(lane.socket(), "command.44", "kiosk.tap", { target: "r-start" });
    await settle();
    lane.socket().serverSays("server.reconcile_command", { commandId: "command.44", sessionId: "wire.1" });
    command(lane.socket(), "command.44", "kiosk.tap", { target: "r-start" });
    await settle();
    expect(sentOf(lane.socket(), "client.reconcile_result")[0]!.payload).toEqual({ commandId: "command.44", state: "running" });
    finish!();
    await settle();
    expect(sentOf(lane.socket(), "client.action_result")).toHaveLength(1);
  });

  it("after a restart on lasting storage, reports a command whose answer it no longer holds as a retryable failure when its act cannot last, never acting again", async () => {
    const storage = lastingStorage();
    const first = await ready({ storage });
    command(first.socket(), "command.45", "kiosk.tap", { target: "r-start" });
    await settle();
    await first.client.stop();
    FakeSocket.reset();
    const second = await ready({ storage });
    second.socket().serverSays("server.reconcile_command", { commandId: "command.45", sessionId: "wire.0" });
    await settle();
    expect(sentOf(second.socket(), "client.reconcile_result")[0]!.payload).toEqual({ commandId: "command.45", state: "unknown", lasting: false });
    command(second.socket(), "command.45", "kiosk.tap", { target: "r-start" });
    await settle();
    expect(second.performed).toHaveLength(0);
    expect(sentOf(second.socket(), "client.action_result")[0]!.payload).toMatchObject({
      commandId: "command.45",
      status: "failed",
      error: "environment_client.answer_not_kept",
      failure: { retryable: true, effect: "unacted" }
    });
  });

  it("keeps every id it received and every answer, however many, until Core retires them", async () => {
    const lane = await ready();
    for (let index = 0; index < 70; index += 1) {
      command(lane.socket(), `command.many.${index}`, "kiosk.tap", { target: "r-start" });
      await settle();
    }
    lane.socket().serverSays("server.reconcile_command", { commandId: "command.many.0", sessionId: "wire.1" });
    lane.socket().serverSays("server.reconcile_command", { commandId: "command.unheard", sessionId: "wire.1" });
    await settle();
    expect(sentOf(lane.socket(), "client.reconcile_result").map((message) => message.payload)).toMatchObject([
      { commandId: "command.many.0", state: "landed", result: { commandId: "command.many.0", status: "succeeded" } },
      { commandId: "command.unheard", state: "not_seen" }
    ]);
  });

  it("forgets exactly the commands Core retires", async () => {
    const lane = await ready();
    for (const id of ["command.r1", "command.r2"]) {
      command(lane.socket(), id, "kiosk.tap", { target: "r-start" });
      await settle();
    }
    lane.socket().serverSays("server.retire_commands", { commandIds: ["command.r1"] });
    await settle();
    lane.socket().serverSays("server.reconcile_command", { commandId: "command.r1", sessionId: "wire.1" });
    lane.socket().serverSays("server.reconcile_command", { commandId: "command.r2", sessionId: "wire.1" });
    await settle();
    const answers = new Map(sentOf(lane.socket(), "client.reconcile_result").map((message) => [message.payload.commandId, message.payload.state]));
    expect(Object.fromEntries(answers)).toEqual({ "command.r1": "not_seen", "command.r2": "landed" });
  });

  it("with storage that does not outlive it, never answers not_seen for a command sent before it started", async () => {
    const lane = await ready();
    lane.socket().serverSays("server.reconcile_command", { commandId: "command.before", sessionId: "wire.0", actionType: "kiosk.tap", parameters: { target: "r-start" } });
    lane.socket().serverSays("server.reconcile_command", { commandId: "command.bare" });
    await settle();
    expect(sentOf(lane.socket(), "client.reconcile_result").map((message) => message.payload)).toEqual([
      { commandId: "command.before", state: "unknown", lasting: false },
      { commandId: "command.bare", state: "unknown" }
    ]);
    command(lane.socket(), "command.before", "kiosk.tap", { target: "r-start" });
    await settle();
    expect(lane.performed, "an unknown answer refuses nothing").toHaveLength(1);
  });

  it("answers not_seen for an id it never received while what it keeps reaches back", async () => {
    const lane = await ready();
    command(lane.socket(), "command.48", "kiosk.tap", { target: "r-start" });
    await settle();
    lane.socket().serverSays("server.reconcile_command", { commandId: "command.unheard", sessionId: "wire.1" });
    await settle();
    expect(sentOf(lane.socket(), "client.reconcile_result")[0]!.payload).toEqual({ commandId: "command.unheard", state: "not_seen" });
  });

  it("reports a command whose answer could not be sent as a retryable failure when it comes again and its act cannot last, never acting again", async () => {
    const lane = await ready();
    lane.socket().failSends = true;
    command(lane.socket(), "command.46", "kiosk.tap", { target: "r-start" });
    await settle();
    expect(lane.performed).toHaveLength(1);
    lane.socket().failSends = false;
    command(lane.socket(), "command.46", "kiosk.tap", { target: "r-start" });
    await settle();
    expect(lane.performed).toHaveLength(1);
    expect(sentOf(lane.socket(), "client.action_result").at(-1)!.payload).toMatchObject({
      commandId: "command.46",
      status: "failed",
      error: "environment_client.interrupted",
      failure: { retryable: true, effect: "unacted" },
      payload: { status: "interrupted", effect: "unknown" }
    });
  });

  it("reports a command a stopped client left in flight once a client on the same storage is ready, and never acts on it again", async () => {
    const storage = clientGatewayMemoryArea();
    const first = await ready({ storage, perform: () => new Promise(() => undefined) });
    command(first.socket(), "command.47", "kiosk.tap", { target: "r-start" });
    await settle();
    await first.client.stop();
    FakeSocket.reset();
    const second = await ready({ storage });
    expect(sentOf(second.socket(), "client.action_result").map((message) => message.payload)).toMatchObject([{ commandId: "command.47", status: "failed", error: "environment_client.interrupted" }]);
    command(second.socket(), "command.47", "kiosk.tap", { target: "r-start" });
    await settle();
    expect(second.performed).toHaveLength(0);
    expect(sentOf(second.socket(), "client.action_result")).toHaveLength(2);
  });
});
