import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "@fluxiq/contracts/core";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FakeSocket } from "../../connection/tests/fake-socket.ts";
import { kioskEnvironment, ticketsScreen, undeclaredActionScreen, welcomeScreen } from "../../tests/environment-fixture.ts";
import { createEnvironmentClient, EnvironmentClientError, type EnvironmentClientOptions } from "../index.ts";

const TOKEN = "synthetic-paired-token.0";

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(0);
}

type Lane = { socket(): FakeSocket; screen: { current: EnvironmentView }; performed: unknown[][]; client: ReturnType<typeof createEnvironmentClient>; errors: string[] };

async function ready(over: Partial<EnvironmentClientOptions> = {}): Promise<Lane> {
  const screen = { current: welcomeScreen };
  const performed: unknown[][] = [];
  const errors: string[] = [];
  const client = createEnvironmentClient(kioskEnvironment, {
    connection: { url: "ws://gateway.test/client", credential: { kind: "paired-client", token: TOKEN } },
    capture: () => screen.current,
    perform: (...args) => {
      performed.push(args);
      return {};
    },
    onError: (message) => errors.push(message),
    WebSocketImpl: FakeSocket,
    ...over
  });
  const starting = client.start();
  await settle();
  await starting;
  FakeSocket.latest().serverSays("server.session_ready", { sessionId: "wire.1", token: TOKEN });
  await settle();
  return { socket: () => FakeSocket.latest(), screen, performed, client, errors };
}

function sentOf(socket: FakeSocket, type: string): Array<{ payload: Record<string, unknown> }> {
  return socket.sent.filter((message) => message.type === type) as unknown as Array<{ payload: Record<string, unknown> }>;
}

function command(socket: FakeSocket, commandId: string, actionType: string, parameters?: JsonObject): void {
  socket.serverSays("server.execute_action", { commandId, actionType, ...(parameters === undefined ? {} : { parameters }) });
}

describe("createEnvironmentClient connection", () => {
  it("says hello for the environment with the paired token, and sends the view once the session is ready", async () => {
    const lane = await ready();
    const hello = sentOf(lane.socket(), "client.hello")[0]!.payload as Record<string, unknown>;
    expect(hello).toMatchObject({ clientType: "custom", token: TOKEN, metadata: { domainId: "kiosk" } });
    expect(hello.capabilities).toEqual([{ id: "kiosk.actions", label: "Ticket kiosk", kind: "action", actionTypes: ["kiosk.tap", "kiosk.type", "kiosk.read"] }]);
    expect(lane.socket().url).toBe("ws://gateway.test/client");
    expect(sentOf(lane.socket(), "client.state_update")[0]!.payload).toEqual({ state: { view: welcomeScreen }, metadata: { domainId: "kiosk", inputId: "kiosk.view" } });
    expect(lane.client.state()).toBe("connected");
  });

  it("asks to be paired when it has no credential, and with a panel session puts no token in the hello", async () => {
    for (const credential of [undefined, { kind: "panel-session" as const }]) {
      FakeSocket.reset();
      const lane = await ready({ connection: { url: "ws://gateway.test/client", ...(credential === undefined ? {} : { credential }) } });
      expect(sentOf(lane.socket(), "client.hello")[0]!.payload).not.toHaveProperty("token");
    }
  });

  it("uses the local engine when the connection names no url", async () => {
    await ready({ connection: { credential: { kind: "paired-client", token: TOKEN } } });
    expect(FakeSocket.latest().url).toBe("ws://127.0.0.1:4777/client");
  });

  it("refuses an API key, which the gateway's hello cannot carry", () => {
    expect(() => createEnvironmentClient(kioskEnvironment, { connection: { credential: { kind: "api-key", key: "synthetic-key" } }, capture: () => welcomeScreen, perform: () => ({}) })).toThrow(EnvironmentClientError);
  });

  it("hears the pairing code a person has to approve", async () => {
    const heard: Array<string | undefined> = [];
    const client = createEnvironmentClient(kioskEnvironment, { connection: { url: "ws://gateway.test/client" }, capture: () => welcomeScreen, perform: () => ({}), onPairing: (code) => heard.push(code), WebSocketImpl: FakeSocket });
    const starting = client.start();
    await settle();
    await starting;
    FakeSocket.latest().serverSays("server.pairing_required", { referenceCode: "REF-7", reason: "approval needed" });
    await settle();
    expect(heard).toEqual(["REF-7"]);
    expect(client.state()).toBe("pairing");
  });

  it("reconnects after a drop and sends the view again", async () => {
    const lane = await ready();
    expect(FakeSocket.created).toHaveLength(1);
    lane.socket().drop();
    await settle();
    expect(lane.client.state()).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    expect(FakeSocket.created).toHaveLength(2);
    FakeSocket.latest().serverSays("server.session_ready", { sessionId: "wire.2", token: TOKEN });
    await settle();
    expect(sentOf(FakeSocket.latest(), "client.state_update")).toHaveLength(1);
    expect(lane.client.state()).toBe("connected");
  });

  it("does not reconnect after stop", async () => {
    const lane = await ready();
    await lane.client.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.created).toHaveLength(1);
    expect(lane.client.state()).toBe("disconnected");
  });
});

describe("createEnvironmentClient views", () => {
  it("refuses a view that lists an action the environment never declared, and sends nothing", async () => {
    const lane = await ready();
    lane.screen.current = undeclaredActionScreen;
    await expect(lane.client.refresh()).rejects.toThrow("environment.undeclared_node_action");
    expect(sentOf(lane.socket(), "client.state_update")).toHaveLength(1);
  });

  it("sends a refreshed view", async () => {
    const lane = await ready();
    lane.screen.current = ticketsScreen;
    await lane.client.refresh();
    const updates = sentOf(lane.socket(), "client.state_update");
    expect(updates).toHaveLength(2);
    expect(updates[1]!.payload.state).toEqual({ view: ticketsScreen });
  });
});

describe("createEnvironmentClient actions", () => {
  it("maps a command's refs and parameters to perform and answers with the settled view", async () => {
    const lane = await ready();
    lane.screen.current = ticketsScreen;
    command(lane.socket(), "command.1", "kiosk.type", { target: "r-pin", text: "hello" });
    await settle();
    expect(lane.performed).toEqual([["type", { target: "r-pin" }, { text: "hello" }]]);
    const result = sentOf(lane.socket(), "client.action_result")[0]!.payload;
    expect(result).toMatchObject({ commandId: "command.1", status: "succeeded", payload: { view: ticketsScreen } });
  });

  it("answers a data action with its data and no view", async () => {
    const lane = await ready({ perform: () => ({ data: [{ title: "Harbour tour" }] }) });
    command(lane.socket(), "command.2", "kiosk.read", {});
    await settle();
    expect(sentOf(lane.socket(), "client.action_result")[0]!.payload).toMatchObject({ commandId: "command.2", status: "succeeded", payload: { data: [{ title: "Harbour tour" }] } });
    expect(sentOf(lane.socket(), "client.action_result")[0]!.payload.payload).not.toHaveProperty("view");
  });

  it("uses the view perform returns instead of capturing one", async () => {
    const lane = await ready({ perform: () => ({ view: ticketsScreen }) });
    command(lane.socket(), "command.3", "kiosk.tap", { target: "r-start" });
    await settle();
    expect(sentOf(lane.socket(), "client.action_result")[0]!.payload).toMatchObject({ payload: { view: ticketsScreen } });
  });

  it("refuses an undeclared action and parameters that do not fit, without calling perform", async () => {
    const lane = await ready();
    command(lane.socket(), "command.4", "kiosk.teleport", { target: "r-start" });
    command(lane.socket(), "command.5", "kiosk.type", { target: "r-pin" });
    await settle();
    expect(lane.performed).toEqual([]);
    const results = sentOf(lane.socket(), "client.action_result").map((message) => message.payload);
    expect(results[0]).toMatchObject({ commandId: "command.4", status: "failed", error: "environment.unknown_action" });
    expect(results[1]).toMatchObject({ commandId: "command.5", status: "failed", error: "environment_client.invalid_params" });
  });

  it("answers a failed result when perform throws", async () => {
    const lane = await ready({ perform: () => { throw new Error("The control is gone."); } });
    command(lane.socket(), "command.6", "kiosk.tap", { target: "r-start" });
    await settle();
    expect(sentOf(lane.socket(), "client.action_result")[0]!.payload).toMatchObject({ status: "failed", error: "environment_client.perform_failed", message: "The control is gone." });
  });

  it("reports an unknown outcome when the screen after the act fails its check, and never sends that view", async () => {
    const lane = await ready();
    lane.screen.current = undeclaredActionScreen;
    command(lane.socket(), "command.7", "kiosk.tap", { target: "r-start" });
    await settle();
    const result = sentOf(lane.socket(), "client.action_result")[0]!.payload;
    expect(result).toMatchObject({ status: "unknown", error: "environment_client.view_refused" });
    expect(result.payload).not.toHaveProperty("view");
  });

  it("answers a repeated command from the first answer and acts once", async () => {
    const lane = await ready();
    command(lane.socket(), "command.8", "kiosk.tap", { target: "r-start" });
    await settle();
    command(lane.socket(), "command.8", "kiosk.tap", { target: "r-start" });
    await settle();
    expect(lane.performed).toHaveLength(1);
    expect(sentOf(lane.socket(), "client.action_result")).toHaveLength(2);
  });
});

describe("createEnvironmentClient recording", () => {
  it("sends a person's recorded act as a recording event and refuses one the environment cannot map", async () => {
    let emit: Parameters<NonNullable<EnvironmentClientOptions["record"]>>[0] | undefined;
    const lane = await ready({ record: (send) => { emit = send; } });
    await emit!({ eventType: "pressed", payload: { node: { ref: "r-start", attributes: { role: "button", text: "Start" } } } });
    const events = sentOf(lane.socket(), "client.recording_event");
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toMatchObject({ domainId: "kiosk", eventType: "pressed" });
    await expect(emit!({ eventType: "wiggled" })).rejects.toThrow("environment_client.recording_unmapped");
    expect(sentOf(lane.socket(), "client.recording_event")).toHaveLength(1);
  });
});
