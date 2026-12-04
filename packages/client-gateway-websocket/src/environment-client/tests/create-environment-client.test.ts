import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { FakeSocket } from "../../connection/tests/fake-socket.ts";
import { duplicateRefScreen, kioskEnvironment, ticketsScreen, undeclaredActionScreen, welcomeScreen } from "../../tests/environment-fixture.ts";
import { createEnvironmentClient, EnvironmentClientError, type EnvironmentClientOptions } from "../index.ts";
import { command, ready, sentOf, settle, TOKEN } from "./lane.ts";

/** The tickets screen as it leaves the client: the PIN's value dropped, its name kept. */
const ticketsSent: EnvironmentView = { ...ticketsScreen, nodes: ticketsScreen.nodes.map((node) => node.ref === "r-pin" ? { ref: "r-pin", attributes: { role: "field", text: "PIN" }, actions: ["type"], secret: ["pin"] } : node) };

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createEnvironmentClient connection", () => {
  it("says hello for the environment with the paired token, and sends the view once the session is ready", async () => {
    const lane = await ready();
    const hello = sentOf(lane.socket(), "client.hello")[0]!.payload as Record<string, unknown>;
    expect(hello).toMatchObject({ clientType: "custom", token: TOKEN, metadata: { domainId: "kiosk" } });
    expect(hello.capabilities).toEqual([{ id: "kiosk.actions", label: "Ticket kiosk", kind: "action", actionTypes: ["kiosk.tap", "kiosk.type", "kiosk.read"], metadata: { answersReconcile: true } }]);
    expect(lane.socket().url).toBe("wss://gateway.test/client");
    expect(sentOf(lane.socket(), "client.state_update")[0]!.payload).toEqual({ state: { view: welcomeScreen }, metadata: { domainId: "kiosk", inputId: "kiosk.view" } });
    expect(lane.client.state()).toBe("connected");
  });

  it("asks to be paired when it has no credential, and with a panel session puts no token in the hello", async () => {
    for (const credential of [undefined, { kind: "panel-session" as const }]) {
      FakeSocket.reset();
      const lane = await ready({ connection: { url: "wss://gateway.test/client", ...(credential === undefined ? {} : { credential }) } });
      expect(sentOf(lane.socket(), "client.hello")[0]!.payload).not.toHaveProperty("token");
    }
  });

  it("uses the local engine when the connection names no url", async () => {
    await ready({ connection: { credential: { kind: "paired-client", token: TOKEN } } });
    expect(FakeSocket.latest().url).toBe("ws://127.0.0.1:4777/client");
  });

  it("refuses an API key, which the gateway's hello cannot carry", () => {
    expect(() => createEnvironmentClient(kioskEnvironment, { connection: { credential: { kind: "api-key", key: "synthetic-key" } }, clientId: "kiosk-1", capture: () => welcomeScreen, perform: () => ({}) })).toThrow(EnvironmentClientError);
  });

  it("refuses a plain object that defineEnvironment did not make, naming the parts it lacks", () => {
    const plain = { id: "kiosk", runtime: "kiosk", title: "Ticket kiosk" } as unknown as typeof kioskEnvironment;
    expect(() => createEnvironmentClient(plain, { connection: { url: "wss://gateway.test/client" }, clientId: "kiosk-1", capture: () => welcomeScreen, perform: () => ({}), WebSocketImpl: FakeSocket })).toThrow(/^environment\.not_defined: createEnvironmentClient needs an environment made with defineEnvironment.*attributes.*actions/su);
  });

  it("hears the pairing code a person has to approve", async () => {
    const heard: Array<string | undefined> = [];
    const client = createEnvironmentClient(kioskEnvironment, { connection: { url: "wss://gateway.test/client" }, clientId: "kiosk-1", capture: () => welcomeScreen, perform: () => ({}), onPairing: (code) => heard.push(code), WebSocketImpl: FakeSocket });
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
    expect(updates[1]!.payload.state).toEqual({ view: ticketsSent });
    expect(JSON.stringify(updates[1])).not.toContain("4321");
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
    expect(result).toMatchObject({ commandId: "command.1", status: "succeeded", payload: { view: ticketsSent } });
    expect(JSON.stringify(result)).not.toContain("4321");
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
    expect(sentOf(lane.socket(), "client.action_result")[0]!.payload).toMatchObject({ payload: { view: ticketsSent } });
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
    lane.socket().serverSays("server.start_recording", { recordingId: "recording.panel.1" });
    await settle();
    await emit!({ eventType: "pressed", payload: { node: { ref: "r-start", attributes: { role: "button", text: "Start" } } } });
    const events = sentOf(lane.socket(), "client.recording_event");
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toMatchObject({ domainId: "kiosk", eventType: "pressed", recordingId: "recording.panel.1" });
    await expect(emit!({ eventType: "wiggled" })).rejects.toThrow("environment_client.recording_unmapped");
    expect(sentOf(lane.socket(), "client.recording_event")).toHaveLength(1);
  });
});

describe("createEnvironmentClient secrets", () => {
  it("drops a secret value from data and a recorded act before they leave, keeping the names", async () => {
    let emit: Parameters<NonNullable<EnvironmentClientOptions["record"]>>[0] | undefined;
    const pinNode = { ref: "r-pin", attributes: { role: "field", text: "PIN", pin: "4321" }, secret: ["pin"] };
    const lane = await ready({ perform: () => ({ data: { fields: [pinNode] } }), record: (send) => { emit = send; } });
    lane.socket().serverSays("server.start_recording", { recordingId: "recording.panel.2" });
    command(lane.socket(), "command.20", "kiosk.read", {});
    await settle();
    await emit!({ eventType: "pressed", payload: { node: pinNode }, target: { node: pinNode } });
    const result = sentOf(lane.socket(), "client.action_result")[0]!;
    const event = sentOf(lane.socket(), "client.recording_event")[0]!;
    expect(result.payload).toMatchObject({ payload: { data: { fields: [{ ref: "r-pin", attributes: { role: "field", text: "PIN" }, secret: ["pin"] }] } } });
    expect(event.payload).toMatchObject({ payload: { node: { ref: "r-pin", attributes: { role: "field", text: "PIN" }, secret: ["pin"] } } });
    expect(JSON.stringify(lane.socket().sent)).not.toContain("4321");
  });
});

describe("createEnvironmentClient address", () => {
  it("refuses a plain ws:// address to another machine, whatever the credential", () => {
    for (const credential of [{ kind: "paired-client" as const, token: TOKEN }, { kind: "panel-session" as const }, undefined]) {
      const create = (): unknown => createEnvironmentClient(kioskEnvironment, { connection: { url: "ws://gateway.test/client", ...(credential === undefined ? {} : { credential }) }, clientId: "kiosk-1", capture: () => welcomeScreen, perform: () => ({}), WebSocketImpl: FakeSocket });
      expect(create).toThrow("environment_client.insecure_url");
      expect(create).toThrow("panel-session");
    }
    expect(FakeSocket.created).toHaveLength(0);
  });

  it("allows plain ws:// to this machine, and wss:// anywhere", async () => {
    for (const url of ["ws://127.0.0.1:4777/client", "ws://localhost:4777/client", "ws://[::1]:4777/client", "wss://gateway.test/client"]) {
      expect(() => createEnvironmentClient(kioskEnvironment, { connection: { url, credential: { kind: "paired-client", token: TOKEN } }, clientId: "kiosk-1", capture: () => welcomeScreen, perform: () => ({}), WebSocketImpl: FakeSocket })).not.toThrow();
    }
  });

  it("refuses an address it cannot read", () => {
    expect(() => createEnvironmentClient(kioskEnvironment, { connection: { url: "not an address" }, clientId: "kiosk-1", capture: () => welcomeScreen, perform: () => ({}) })).toThrow("environment_client.invalid_url");
  });
});

describe("createEnvironmentClient refusals", () => {
  it("never puts a ref in the message of a refused view", async () => {
    const lane = await ready();
    lane.screen.current = duplicateRefScreen;
    const refused = await lane.client.refresh().then(() => "sent", (error: unknown) => (error instanceof Error ? error.message : String(error)));
    expect(refused).toContain("environment.duplicate_ref");
    expect(refused).not.toContain("r-twin");
    command(lane.socket(), "command.30", "kiosk.tap", { target: "r-start" });
    await settle();
    const result = sentOf(lane.socket(), "client.action_result")[0]!.payload;
    expect(result).toMatchObject({ status: "unknown", error: "environment_client.view_refused" });
    expect(JSON.stringify(result)).not.toContain("r-twin");
  });
});
