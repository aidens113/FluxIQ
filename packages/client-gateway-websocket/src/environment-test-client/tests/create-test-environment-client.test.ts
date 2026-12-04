import { describe, expect, it } from "vitest";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, type ClientGatewayClientMessage } from "@fluxiq/contracts/client-gateway";
import { duplicateRefScreen, kioskEnvironment, ticketsScreen, undeclaredActionScreen, welcomeScreen } from "../../tests/environment-fixture.ts";
import { EnvironmentClientError } from "../../environment-client/index.ts";
import { createTestEnvironmentClient, type TestEnvironmentLink } from "../index.ts";

type Sent = { type: string; payload: Record<string, unknown> };

function link(): { link: TestEnvironmentLink; sent: Sent[] } {
  const sent: Sent[] = [];
  return { sent, link: { send: async (type, payload) => { sent.push({ type, payload: payload as unknown as Record<string, unknown> }); } } };
}

function world() {
  return createTestEnvironmentClient(kioskEnvironment, {
    screens: { welcome: welcomeScreen, tickets: ticketsScreen },
    on: [
      { action: "tap", from: "welcome", target: "r-start", to: "tickets" },
      { action: "read", from: "tickets", data: [{ title: "Harbour tour" }] },
      { action: "type", from: "tickets", params: { text: "0000" }, error: "pin.rejected" }
    ]
  });
}

async function execute(client: { receive: ReturnType<typeof world>["receive"] }, commandId: string, actionType: string, parameters: Record<string, unknown>): Promise<void> {
  await client.receive({ type: "server.execute_action", payload: { commandId, actionType, parameters, lasting: false } });
}

describe("createTestEnvironmentClient", () => {
  it("says hello, then sends its view when the session is ready", async () => {
    const client = world();
    const out = link();
    await client.attach(out.link);
    await client.receive({ type: "server.session_ready", payload: { sessionId: "s1", token: "synthetic" } });
    expect(out.sent.map((message) => message.type)).toEqual(["client.hello", "client.state_update"]);
    expect(out.sent[0]!.payload).toMatchObject({ clientType: "custom", metadata: { domainId: "kiosk" } });
    expect(out.sent[1]!.payload).toEqual({ state: { view: welcomeScreen }, metadata: { domainId: "kiosk", inputId: "kiosk.view" } });
  });

  it("follows a transition to the next screen and answers its view", async () => {
    const client = world();
    const out = link();
    await client.attach(out.link, { hello: false });
    await execute(client, "command.1", "kiosk.tap", { target: "r-start" });
    expect(client.screen()).toBe("tickets");
    expect(out.sent[0]).toMatchObject({ type: "client.action_result", payload: { commandId: "command.1", status: "succeeded", payload: { view: { settled: true } } } });
    const pin = (out.sent[0]!.payload.payload as { view: typeof ticketsScreen }).view.nodes.find((node) => node.ref === "r-pin");
    expect(pin).toEqual({ ref: "r-pin", attributes: { role: "field", text: "PIN" }, actions: ["type"], secret: ["pin"] });
    expect(JSON.stringify(out.sent)).not.toContain("4321");
    expect(client.performed()).toEqual([{ action: "tap", refs: { target: "r-start" }, params: {}, screen: "welcome" }]);
  });

  it("answers a data action with its data", async () => {
    const client = world();
    const out = link();
    await client.attach(out.link, { hello: false });
    await execute(client, "command.1", "kiosk.tap", { target: "r-start" });
    await execute(client, "command.2", "kiosk.read", {});
    expect(out.sent[1]!.payload).toMatchObject({ status: "succeeded", payload: { data: [{ title: "Harbour tour" }] } });
    expect(out.sent[1]!.payload.payload).not.toHaveProperty("view");
  });

  it("answers a rule's own error as failed and stays on its screen", async () => {
    const client = world();
    const out = link();
    await client.attach(out.link, { hello: false });
    await execute(client, "command.1", "kiosk.tap", { target: "r-start" });
    await execute(client, "command.2", "kiosk.type", { target: "r-pin", text: "0000" });
    expect(out.sent[1]!.payload).toMatchObject({ status: "failed", error: "pin.rejected" });
    expect(client.screen()).toBe("tickets");
  });

  it("refuses an undeclared action, a node that is not showing, an action the node does not offer, and a move no rule makes", async () => {
    const client = world();
    const out = link();
    await client.attach(out.link, { hello: false });
    await execute(client, "command.1", "kiosk.teleport", { target: "r-start" });
    await execute(client, "command.2", "kiosk.tap", { target: "r-missing" });
    await execute(client, "command.3", "kiosk.type", { target: "r-start", text: "x" });
    await execute(client, "command.4", "kiosk.read", {});
    const codes = out.sent.map((message) => message.payload.error);
    expect(codes).toEqual(["environment.unknown_action", "environment.target_not_found", "environment.action_not_offered", "environment_client.no_transition"]);
    expect(client.screen()).toBe("welcome");
    expect(client.performed()).toEqual([]);
  });

  it("names no ref in the message of a refused command", async () => {
    const client = world();
    const out = link();
    await client.attach(out.link, { hello: false });
    await execute(client, "command.1", "kiosk.tap", { target: "r-missing" });
    await execute(client, "command.2", "kiosk.type", { target: "r-start", text: "x" });
    expect(out.sent.map((message) => message.payload.error)).toEqual(["environment.target_not_found", "environment.action_not_offered"]);
    expect(out.sent[1]!.payload.message).toContain("nodes[1]");
    expect(JSON.stringify(out.sent)).not.toMatch(/r-missing|r-start/u);
  });

  it("refuses to be made from a screen whose message would name a ref", () => {
    expect(() => createTestEnvironmentClient(kioskEnvironment, { screens: { twins: duplicateRefScreen }, on: [] })).toThrow(/^(?!.*r-twin).*environment\.duplicate_ref/u);
  });

  it("answers no_transition when the node offers the action but no rule moves it", async () => {
    const client = createTestEnvironmentClient(kioskEnvironment, { screens: { welcome: welcomeScreen }, on: [] });
    const out = link();
    await client.attach(out.link, { hello: false });
    await execute(client, "command.1", "kiosk.tap", { target: "r-start" });
    expect(out.sent[0]!.payload).toMatchObject({ status: "failed", error: "environment_client.no_transition" });
  });

  it("refuses to be made from a screen or a rule the definition does not allow", () => {
    expect(() => createTestEnvironmentClient(kioskEnvironment, { screens: { bad: undeclaredActionScreen }, on: [] })).toThrow(EnvironmentClientError);
    expect(() => createTestEnvironmentClient(kioskEnvironment, { screens: { welcome: welcomeScreen }, on: [{ action: "teleport", to: "welcome" }] })).toThrow("environment.unknown_action");
    expect(() => createTestEnvironmentClient(kioskEnvironment, { screens: { welcome: welcomeScreen }, on: [{ action: "tap", to: "nowhere" }] })).toThrow("environment_client.unknown_screen");
  });

  it("needs a link before it can send", async () => {
    await expect(world().sendView()).rejects.toThrow("environment_client.not_attached");
  });

  it("speaks the gateway's own messages, so a mock gateway client can carry it", async () => {
    const client = world();
    const envelopes: ClientGatewayClientMessage[] = [];
    await client.attach({
      send: async (type, payload) => {
        envelopes.push({ id: `m.${envelopes.length}`, type, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: 0, payload } as ClientGatewayClientMessage);
      }
    });
    expect(envelopes[0]!.type).toBe("client.hello");
  });
});
