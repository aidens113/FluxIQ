// A client keeps what it needs to answer for a command until Core says the
// command is settled for good (`server.retire_commands`), with no count and no
// timer. Core says so once a command it sent is closed, to the client it went
// to, and only to a client that answers reconcile questions; one away at that
// moment hears it on its next ready session. Core asks about a command with
// what a client that kept nothing needs to answer honestly, and takes an
// `unknown` for an act that cannot last as a failure that did nothing.

import { describe, expect, it } from "vitest";
import {
  CLIENT_GATEWAY_PROTOCOL_VERSION,
  ClientGatewayService,
  type ClientGatewayCapability,
  type ClientGatewayClientMessage,
  type ClientGatewayReconcileAnswer,
  type ClientGatewayServerMessage
} from "../index.ts";

const ANSWERS: ClientGatewayCapability = { id: "example.reconcile", kind: "action", metadata: { answersReconcile: true } };
const SILENT: ClientGatewayCapability = { id: "example.actions", kind: "action" };

type Responder = (commandId: string) => Omit<ClientGatewayReconcileAnswer, "commandId"> | undefined;

describe("command retirement", () => {
  it("tells the client a command is settled once its result arrives", async () => {
    const { gateway, client } = await harness([ANSWERS], 10_000);
    const response = gateway.executeAction(client.sessionId, { actionType: "example.press" });
    await gateway.receive(client.sessionId, message("client.action_result", { commandId: response.commandId, status: "succeeded" }));
    await response.result;
    await waitFor(() => client.of("server.retire_commands").length > 0);
    expect(client.of("server.retire_commands").map((item) => item.payload)).toEqual([{ commandIds: [response.commandId] }]);
    await gateway.close();
  });

  it("never sends one to a client that did not say it answers reconcile questions", async () => {
    const { gateway, client } = await harness([SILENT], 10_000);
    const response = gateway.executeAction(client.sessionId, { actionType: "example.press" });
    await gateway.receive(client.sessionId, message("client.action_result", { commandId: response.commandId, status: "succeeded" }));
    await response.result;
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(client.of("server.retire_commands")).toEqual([]);
    await gateway.close();
  });

  it("sends a retirement owed while the client was away on its next ready session", async () => {
    const { gateway, client } = await harness([ANSWERS], 20);
    const response = gateway.executeAction(client.sessionId, { actionType: "example.press" });
    gateway.disconnect(client.sessionId, "socket closed");
    await expect(response.result).resolves.toMatchObject({ status: "timed_out" });
    const back = await pair(gateway, "extension.1", [ANSWERS]);
    await waitFor(() => back.of("server.retire_commands").length > 0);
    expect(back.of("server.retire_commands").map((item) => item.payload)).toEqual([{ commandIds: [response.commandId] }]);
    expect(client.of("server.retire_commands")).toEqual([]);
    await gateway.close();
  });

  it("asks with the session the command went to and the act it carried, and asks nothing about a settled command", async () => {
    const { gateway, client } = await harness([ANSWERS], 20, () => ({ state: "not_seen" }));
    const response = gateway.executeAction(client.sessionId, { actionType: "example.press", parameters: { slot: 2 } });
    await response.result;
    expect(client.of("server.reconcile_command").map((item) => item.payload)).toEqual([{ commandId: response.commandId, sessionId: client.sessionId, actionType: "example.press", parameters: { slot: 2 } }]);
    expect(await gateway.reconcileAction(response.commandId)).toBeUndefined();
    expect(client.of("server.reconcile_command")).toHaveLength(1);
    await gateway.close();
  });

  it("settles an unknown answer for an act that cannot last as a failure that did nothing, and holds any other back", async () => {
    const short = await harness([ANSWERS], 20, () => ({ state: "unknown", lasting: false }));
    const retried = short.gateway.executeAction(short.client.sessionId, { actionType: "example.press" });
    await expect(retried.result).resolves.toMatchObject({
      status: "failed",
      failure: { code: "client_gateway.command_unknown_not_lasting", retryable: true, effect: "unacted" },
      payload: { status: "unknown_not_lasting" },
      metadata: { reconciled: "unknown" }
    });
    await short.gateway.close();
    const lasting = await harness([ANSWERS], 20, () => ({ state: "unknown", lasting: true }));
    const held = lasting.gateway.executeAction(lasting.client.sessionId, { actionType: "example.press" });
    await expect(held.result).resolves.toMatchObject({ status: "timed_out", metadata: { reconciled: "unknown" } });
    await lasting.gateway.close();
  });
});

type Client = { sessionId: string; of<T extends ClientGatewayServerMessage["type"]>(type: T): Extract<ClientGatewayServerMessage, { type: T }>[] };

async function harness(capabilities: ClientGatewayCapability[], commandTimeoutMs: number, responder?: Responder): Promise<{ gateway: ClientGatewayService; client: Client }> {
  const gateway = new ClientGatewayService({ commandTimeoutMs, reconcileAnswerMs: 30 });
  return { gateway, client: await pair(gateway, "extension.1", capabilities, responder) };
}

/** A paired client whose socket keeps everything it is sent, and answers each reconcile question with `responder` when given. */
async function pair(gateway: ClientGatewayService, clientId: string, capabilities: ClientGatewayCapability[], responder?: Responder): Promise<Client> {
  let sessionId = "";
  const sent: ClientGatewayServerMessage[] = [];
  const socket = {
    send: (raw: string) => {
      const outgoing = JSON.parse(raw) as ClientGatewayServerMessage;
      sent.push(outgoing);
      if (outgoing.type !== "server.reconcile_command" || !responder) return;
      const commandId = outgoing.payload.commandId;
      const answer = responder(commandId);
      if (answer) setTimeout(() => void gateway.receive(sessionId, message("client.reconcile_result", { commandId, ...answer })), 1);
    }
  };
  const session = gateway.connect({ socket });
  sessionId = session.sessionId;
  await gateway.receive(sessionId, message("client.hello", { clientId, clientType: "extension", name: clientId, capabilities }));
  const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === sessionId);
  if (pairing) await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "user.retire" });
  return {
    sessionId,
    of: <T extends ClientGatewayServerMessage["type"]>(type: T) => sent.filter((item): item is Extract<ClientGatewayServerMessage, { type: T }> => item.type === type)
  };
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let tries = 0; tries < 200 && !condition(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 1));
}

function message<TType extends ClientGatewayClientMessage["type"]>(type: TType, payload: Extract<ClientGatewayClientMessage, { type: TType }>["payload"]): Extract<ClientGatewayClientMessage, { type: TType }> {
  return { id: `message.${Math.random().toString(36).slice(2)}`, type, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), payload } as Extract<ClientGatewayClientMessage, { type: TType }>;
}
