// A client keeps what it needs to answer for a command until Core says the
// command is settled for good (`server.retire_commands`), or until a session of
// it becomes ready and Core's declaration (`server.outstanding_commands`) does
// not name it, with no count and no timer. Core retires a command once it is
// closed, to a live session of the client it went to, and only to a client that
// answers reconcile questions; for a client away at that moment Core keeps
// nothing, because the declaration its next session hears covers it. Core asks
// about a command with what a client that kept nothing needs to answer
// honestly, and takes an `unknown` for an act that cannot last as a failure
// that did nothing.

import { describe, expect, it } from "vitest";
import {
  CLIENT_GATEWAY_PROTOCOL_VERSION,
  ClientGatewayService,
  type ClientGatewayActionResponse,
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

  it("never sends a retirement or a declaration to a client that did not say it answers reconcile questions", async () => {
    const { gateway, client } = await harness([SILENT], 10_000);
    const response = gateway.executeAction(client.sessionId, { actionType: "example.press" });
    await gateway.receive(client.sessionId, message("client.action_result", { commandId: response.commandId, status: "succeeded" }));
    await response.result;
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(client.of("server.retire_commands")).toEqual([]);
    expect(client.of("server.outstanding_commands")).toEqual([]);
    await gateway.close();
  });

  it("keeps nothing for a client away across many closes: its return hears only the commands still open, and no retirement", async () => {
    const { gateway, client } = await harness([ANSWERS], 20);
    const closing = Array.from({ length: 6 }, (_, index) => gateway.executeAction(client.sessionId, { actionType: "example.press", parameters: { slot: index } }));
    const open = gateway.executeAction(client.sessionId, { actionType: "example.hold", timeoutMs: 60_000 });
    gateway.disconnect(client.sessionId, "socket closed");
    for (const response of closing) await expect(response.result).resolves.toMatchObject({ status: "timed_out" });
    const back = await pair(gateway, "extension.1", [ANSWERS]);
    await waitFor(() => back.of("server.outstanding_commands").length > 0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(back.of("server.outstanding_commands").map((item) => item.payload)).toEqual([{ sessionId: back.sessionId, commands: [{ commandId: open.commandId, sessionId: client.sessionId }] }]);
    expect(back.of("server.retire_commands")).toEqual([]);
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

describe("outstanding commands declaration", () => {
  it("names nothing a restarted Core no longer knows, so the client may forget an id it was owed", async () => {
    const before = await harness([ANSWERS], 20);
    const owed = before.gateway.executeAction(before.client.sessionId, { actionType: "example.press" });
    before.gateway.disconnect(before.client.sessionId, "socket closed");
    await expect(owed.result).resolves.toMatchObject({ status: "timed_out" });
    await before.gateway.close();
    const restarted = new ClientGatewayService({ commandTimeoutMs: 20, reconcileAnswerMs: 30 });
    const back = await pair(restarted, "extension.1", [ANSWERS]);
    await waitFor(() => back.of("server.outstanding_commands").length > 0);
    expect(back.of("server.outstanding_commands").map((item) => item.payload)).toEqual([{ sessionId: back.sessionId, commands: [] }]);
    expect(back.of("server.retire_commands")).toEqual([]);
    await restarted.close();
  });

  it("names a command open when it is read, and retires that command afterwards on the same session", async () => {
    const { gateway, client } = await harness([ANSWERS], 150);
    const racing = gateway.executeAction(client.sessionId, { actionType: "example.press" });
    gateway.disconnect(client.sessionId, "socket closed");
    const back = await pair(gateway, "extension.1", [ANSWERS], () => ({ state: "not_seen" }));
    await expect(racing.result).resolves.toMatchObject({ status: "failed", metadata: { reconciled: "not_seen" } });
    await waitFor(() => back.of("server.retire_commands").length > 0);
    const declared = back.types().indexOf("server.outstanding_commands");
    const retired = back.types().indexOf("server.retire_commands");
    expect(back.of("server.outstanding_commands").map((item) => item.payload)).toEqual([{ sessionId: back.sessionId, commands: [{ commandId: racing.commandId, sessionId: client.sessionId }] }]);
    expect(back.of("server.retire_commands").map((item) => item.payload)).toEqual([{ commandIds: [racing.commandId] }]);
    expect(declared).toBeGreaterThanOrEqual(0);
    expect(retired).toBeGreaterThan(declared);
    await gateway.close();
  });

  it("goes out before any command on a reconnected session, even one dispatched the moment it is ready", async () => {
    const { gateway, client } = await harness([ANSWERS], 10_000);
    const open = gateway.executeAction(client.sessionId, { actionType: "example.hold" });
    let early: ClientGatewayActionResponse | undefined;
    const back = await pair(gateway, "extension.1", [ANSWERS], undefined, {
      token: client.token(),
      onReady: (sessionId) => { early = gateway.executeAction(sessionId, { actionType: "example.early" }); }
    });
    expect(back.of("server.pairing_required")).toEqual([]);
    expect(early).toBeDefined();
    expect(back.types().slice(0, 3)).toEqual(["server.session_ready", "server.outstanding_commands", "server.execute_action"]);
    expect(back.of("server.outstanding_commands").map((item) => item.payload)).toEqual([{ sessionId: back.sessionId, commands: [{ commandId: open.commandId, sessionId: client.sessionId }] }]);
    expect(back.of("server.execute_action").map((item) => item.payload.commandId)).toEqual([early?.commandId]);
    await gateway.close();
  });

  it("goes out right after a newly paired session is ready, before a command dispatched the moment it is ready", async () => {
    const gateway = new ClientGatewayService({ commandTimeoutMs: 10_000, reconcileAnswerMs: 30 });
    let early: ClientGatewayActionResponse | undefined;
    const client = await pair(gateway, "extension.1", [ANSWERS], undefined, {
      onReady: (sessionId) => { early = gateway.executeAction(sessionId, { actionType: "example.early" }); }
    });
    expect(early).toBeDefined();
    const ready = client.types().indexOf("server.session_ready");
    expect(client.types().slice(ready, ready + 3)).toEqual(["server.session_ready", "server.outstanding_commands", "server.execute_action"]);
    expect(client.of("server.outstanding_commands").map((item) => item.payload)).toEqual([{ sessionId: client.sessionId, commands: [] }]);
    await gateway.close();
  });

  it("keeps every open command askable and declared, however many are open: no count lets the oldest go", async () => {
    const { gateway, client } = await harness([ANSWERS], 60_000);
    const open = Array.from({ length: 600 }, (_, index) => gateway.executeAction(client.sessionId, { actionType: "example.hold", parameters: { slot: index } }));
    const oldest = open[0]!;
    gateway.disconnect(client.sessionId, "socket closed");
    const back = await pair(gateway, "extension.1", [ANSWERS], () => ({ state: "running" }));
    await waitFor(() => back.of("server.outstanding_commands").length > 0);
    const declared = back.of("server.outstanding_commands")[0]?.payload.commands ?? [];
    expect(declared).toHaveLength(600);
    expect(declared[0]).toEqual({ commandId: oldest.commandId, sessionId: client.sessionId });
    const asked = gateway.reconcileAction(oldest.commandId);
    await waitFor(() => back.of("server.reconcile_command").length > 0);
    expect(back.of("server.reconcile_command").map((item) => item.payload.commandId)).toEqual([oldest.commandId]);
    await expect(asked).resolves.toMatchObject({ commandId: oldest.commandId });
    await gateway.close();
  });
});

type Client = {
  sessionId: string;
  of<T extends ClientGatewayServerMessage["type"]>(type: T): Extract<ClientGatewayServerMessage, { type: T }>[];
  types(): ClientGatewayServerMessage["type"][];
  token(): string;
};

type PairOptions = {
  /** Resume with this credential instead of pairing anew. */
  token?: string;
  /** Called the moment the socket is sent `server.session_ready`, before anything after it. */
  onReady?: (sessionId: string) => void;
};

async function harness(capabilities: ClientGatewayCapability[], commandTimeoutMs: number, responder?: Responder): Promise<{ gateway: ClientGatewayService; client: Client }> {
  const gateway = new ClientGatewayService({ commandTimeoutMs, reconcileAnswerMs: 30 });
  return { gateway, client: await pair(gateway, "extension.1", capabilities, responder) };
}

/** A client whose socket keeps everything it is sent, and answers each reconcile question with `responder` when given. */
async function pair(gateway: ClientGatewayService, clientId: string, capabilities: ClientGatewayCapability[], responder?: Responder, options: PairOptions = {}): Promise<Client> {
  let sessionId = "";
  const sent: ClientGatewayServerMessage[] = [];
  const socket = {
    send: (raw: string) => {
      const outgoing = JSON.parse(raw) as ClientGatewayServerMessage;
      sent.push(outgoing);
      if (outgoing.type === "server.session_ready") options.onReady?.(outgoing.payload.sessionId);
      if (outgoing.type !== "server.reconcile_command" || !responder) return;
      const commandId = outgoing.payload.commandId;
      const answer = responder(commandId);
      if (answer) setTimeout(() => void gateway.receive(sessionId, message("client.reconcile_result", { commandId, ...answer })), 1);
    }
  };
  const session = gateway.connect({ socket });
  sessionId = session.sessionId;
  await gateway.receive(sessionId, message("client.hello", { clientId, clientType: "extension", name: clientId, capabilities, ...(options.token !== undefined ? { token: options.token } : {}) }));
  const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === sessionId);
  if (pairing) await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "user.retire" });
  return {
    sessionId,
    of: <T extends ClientGatewayServerMessage["type"]>(type: T) => sent.filter((item): item is Extract<ClientGatewayServerMessage, { type: T }> => item.type === type),
    types: () => sent.map((item) => item.type),
    token: () => {
      const ready = [...sent].reverse().find((item) => item.type === "server.session_ready");
      if (!ready || ready.type !== "server.session_ready") throw new Error("Expected a ready token.");
      return ready.payload.token;
    }
  };
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let tries = 0; tries < 200 && !condition(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 1));
}

function message<TType extends ClientGatewayClientMessage["type"]>(type: TType, payload: Extract<ClientGatewayClientMessage, { type: TType }>["payload"]): Extract<ClientGatewayClientMessage, { type: TType }> {
  return { id: `message.${Math.random().toString(36).slice(2)}`, type, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), payload } as Extract<ClientGatewayClientMessage, { type: TType }>;
}
