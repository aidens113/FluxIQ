// Which connected clients a piece of work may act in (t1114, tenant isolation): a person's run only in
// sessions that person paired, and only in the one it names when it names one; no frame, any session.
import { describe, expect, it } from "vitest";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, ClientGatewayService, type ClientGatewayClientMessage } from "../../client-gateway/index.ts";
import { ClientGatewayRuntimeTransport } from "../index.ts";

const click = { kind: "execute_action" as const, lasting: true, domainId: "web-automation", actionType: "web.dom.click" };

describe("ClientGatewayRuntimeTransport.actingFor", () => {
  it("sends a person's work only to a session that person paired, even when another person's is newer", async () => {
    let clock = 1_000;
    const gateway = new ClientGatewayService({ commandTimeoutMs: 1000, now: () => clock });
    const anas = await paired(gateway, "extension.ana", "user.ana");
    clock += 10;
    const bos = await paired(gateway, "extension.bo", "user.bo");
    const transport = new ClientGatewayRuntimeTransport({ gateway });
    const sent = ClientGatewayRuntimeTransport.actingFor({ operatorUserId: "user.ana" }, () => transport.dispatch(click));
    expect(sentTo(gateway, bos.sessionId)).toBe("");
    await answer(gateway, anas.sessionId);
    await expect(sent).resolves.toMatchObject({ status: "succeeded" });
    await gateway.close();
  });

  it("sends to exactly the session the work names, and refuses one that is another person's", async () => {
    let clock = 1_000;
    const gateway = new ClientGatewayService({ commandTimeoutMs: 1000, now: () => clock });
    const first = await paired(gateway, "extension.ana", "user.ana");
    clock += 10;
    const second = await paired(gateway, "extension.ana-laptop", "user.ana");
    const bos = await paired(gateway, "extension.bo", "user.bo");
    const transport = new ClientGatewayRuntimeTransport({ gateway });
    const sent = ClientGatewayRuntimeTransport.actingFor({ sessionId: first.sessionId, operatorUserId: "user.ana" }, () => transport.dispatch(click));
    expect(sentTo(gateway, second.sessionId)).toBe("");
    await answer(gateway, first.sessionId);
    await expect(sent).resolves.toMatchObject({ status: "succeeded" });
    const stolen = await ClientGatewayRuntimeTransport.actingFor({ sessionId: bos.sessionId, operatorUserId: "user.ana" }, () => transport.dispatch(click));
    expect(stolen).toMatchObject({ status: "rejected" });
    expect(sentTo(gateway, bos.sessionId)).toBe("");
    await gateway.close();
  });

  it("refuses rather than reaching past the person's sessions when none of theirs is connected", async () => {
    const gateway = new ClientGatewayService({ commandTimeoutMs: 1000 });
    const bos = await paired(gateway, "extension.bo", "user.bo");
    const transport = new ClientGatewayRuntimeTransport({ gateway });
    const refused = await ClientGatewayRuntimeTransport.actingFor({ operatorUserId: "user.ana" }, () => transport.dispatch(click));
    expect(refused).toMatchObject({ status: "rejected" });
    expect(sentTo(gateway, bos.sessionId)).toBe("");
    await gateway.close();
  });
});

async function paired(gateway: ClientGatewayService, clientId: string, approvedByUserId: string) {
  const session = gateway.connect({ socket: { send: () => undefined } });
  await gateway.receive(session.sessionId, message("client.hello", {
    clientId, clientType: "extension", name: "Web Extension",
    capabilities: [{ id: "web.actions", kind: "action", actionTypes: ["web.dom.click"], metadata: { domainId: "web-automation" } }],
    metadata: { domainId: "web-automation" }
  }));
  const pairingCode = gateway.snapshot().pairings.find((pairing) => pairing.requestedBySessionId === session.sessionId)?.pairingCode ?? "";
  await gateway.approvePairing(pairingCode, { approvedByUserId });
  return session;
}

function sentTo(gateway: ClientGatewayService, sessionId: string): string {
  const executes = gateway.outbound(sessionId).filter((each) => each.type === "server.execute_action");
  const last = executes[executes.length - 1];
  return last?.type === "server.execute_action" ? last.payload.commandId : "";
}

async function answer(gateway: ClientGatewayService, sessionId: string): Promise<void> {
  let commandId = "";
  for (let turn = 0; turn < 50 && !commandId; turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    commandId = sentTo(gateway, sessionId);
  }
  expect(commandId).not.toBe("");
  await gateway.receive(sessionId, message("client.action_result", { commandId, status: "succeeded", message: "clicked" }));
}

function message<TType extends ClientGatewayClientMessage["type"]>(type: TType, payload: Extract<ClientGatewayClientMessage, { type: TType }>["payload"]): Extract<ClientGatewayClientMessage, { type: TType }> {
  return { id: `message.${Math.random().toString(36).slice(2)}`, type, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), payload } as Extract<ClientGatewayClientMessage, { type: TType }>;
}
