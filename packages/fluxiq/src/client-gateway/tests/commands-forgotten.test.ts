// What Core keeps of a command it closed, so a result that arrives afterwards is
// known for what it is: kept only while something may still come back. A
// command whose answer Core took is dropped at once. One Core gave up on is kept
// until its client acknowledges (`client.commands_forgotten`) the retirement
// that named it or the declaration that covered it without saying it will still
// report it, until its one late result is filed, or until its client has no
// session left in the registry. The session the command first went to being
// dropped never decides it.

import { describe, expect, it } from "vitest";
import {
  CLIENT_GATEWAY_PROTOCOL_VERSION,
  ClientGatewayService,
  type ClientGatewayCapability,
  type ClientGatewayClientMessage,
  type ClientGatewayLateActionResult,
  type ClientGatewayServerMessage
} from "../index.ts";
import { pairedCredentials } from "./paired-credentials.ts";
import type { ClientGatewayTimedWait } from "../service/index.ts";

const ANSWERS: ClientGatewayCapability = { id: "example.reconcile", kind: "action", metadata: { answersReconcile: true } };
const SILENT: ClientGatewayCapability = { id: "example.actions", kind: "action" };

describe("a closed command's late-result record", () => {
  it("of many commands given up on, on one live session of a reconciling client, is dropped once the client acknowledges their retirement, except one it will still report", async () => {
    const timers = manualTimers();
    const gateway = new ClientGatewayService({ commandTimeoutMs: 60_000, reconcileAnswerMs: 5, startTimer: timers.startTimer });
    const client = await pair(gateway, "extension.1", [ANSWERS]);
    const responses = Array.from({ length: 40 }, (_, index) => gateway.executeAction(client.sessionId, { lasting: true, actionType: "example.press", parameters: { slot: index } }));
    for (const response of responses) timers.fire(response.commandId);
    for (const response of responses) await expect(response.result).resolves.toMatchObject({ status: "timed_out" });
    const ids = responses.map((response) => response.commandId);
    await waitFor(() => client.of("server.retire_commands").flatMap((item) => item.payload.commandIds).length === ids.length);
    const named = ids.at(-1)!;
    const lates = listen(gateway);

    await gateway.receive(client.sessionId, message("client.commands_forgotten", { retired: ids, reporting: [named] }));
    for (const commandId of ids) await gateway.receive(client.sessionId, message("client.action_result", { commandId, status: "succeeded" }));
    await gateway.receive(client.sessionId, message("client.action_result", { commandId: named, status: "succeeded" }));

    expect(lates.map((late) => late.commandId), "only the named one, and only once").toEqual([named]);
    await gateway.close();
  });

  it("is dropped by a declaration's acknowledgement when that declaration covered it, but not when the command closed after the declaration went out", async () => {
    const timers = manualTimers();
    const gateway = new ClientGatewayService({ commandTimeoutMs: 60_000, reconcileAnswerMs: 5, startTimer: timers.startTimer });
    const first = await pair(gateway, "extension.1", [ANSWERS]);
    const before = gateway.executeAction(first.sessionId, { lasting: true, actionType: "example.press" });
    const after = gateway.executeAction(first.sessionId, { lasting: true, actionType: "example.hold" });
    gateway.disconnect(first.sessionId, "socket closed");
    timers.fire(before.commandId);
    await expect(before.result).resolves.toMatchObject({ status: "timed_out" });
    const back = await pair(gateway, "extension.1", [ANSWERS]);
    await waitFor(() => back.of("server.outstanding_commands").length > 0);
    expect(back.of("server.outstanding_commands").map((item) => item.payload.commands)).toEqual([[{ commandId: after.commandId, sessionId: first.sessionId }]]);
    timers.fire(after.commandId);
    await expect(after.result).resolves.toMatchObject({ status: "timed_out" });
    const lates = listen(gateway);

    await gateway.receive(back.sessionId, message("client.commands_forgotten", { declarationSessionId: back.sessionId, reporting: [] }));
    await gateway.receive(back.sessionId, message("client.action_result", { commandId: before.commandId, status: "succeeded" }));
    await gateway.receive(back.sessionId, message("client.action_result", { commandId: after.commandId, status: "succeeded" }));

    expect(lates.map((late) => late.commandId)).toEqual([after.commandId]);
    await gateway.close();
  });

  it("of a command that closes after its first session was dropped is kept while its client is still known, so a late result on its live session is filed", async () => {
    const timers = manualTimers();
    const gateway = new ClientGatewayService({ commandTimeoutMs: 60_000, reconcileAnswerMs: 5, startTimer: timers.startTimer, endedSessionLimit: 1 });
    const first = await pair(gateway, "extension.1", [SILENT]);
    const command = gateway.executeAction(first.sessionId, { lasting: true, actionType: "example.press" });
    gateway.disconnect(first.sessionId, "socket closed");
    const back = await pair(gateway, "extension.1", [SILENT]);
    pushOutOneEndedSession(gateway);
    expect(gateway.snapshot().sessions.map((session) => session.sessionId), "the first session was dropped").not.toContain(first.sessionId);
    timers.fire(command.commandId);
    await expect(command.result).resolves.toMatchObject({ status: "timed_out" });
    const lates = listen(gateway);

    await gateway.receive(back.sessionId, message("client.action_result", { commandId: command.commandId, status: "succeeded" }));

    expect(lates).toEqual([expect.objectContaining({ commandId: command.commandId, closedAs: "timed_out", sameSession: false })]);
    await gateway.close();
  });

  it("is dropped once its client has no session left in the registry", async () => {
    const timers = manualTimers();
    const gateway = new ClientGatewayService({ commandTimeoutMs: 60_000, reconcileAnswerMs: 5, startTimer: timers.startTimer, endedSessionLimit: 1 });
    const first = await pair(gateway, "extension.1", [SILENT]);
    const command = gateway.executeAction(first.sessionId, { lasting: true, actionType: "example.press" });
    timers.fire(command.commandId);
    await expect(command.result).resolves.toMatchObject({ status: "timed_out" });
    gateway.disconnect(first.sessionId, "socket closed");
    pushOutOneEndedSession(gateway);
    const back = await pair(gateway, "extension.1", [SILENT]);
    const lates = listen(gateway);

    await gateway.receive(back.sessionId, message("client.action_result", { commandId: command.commandId, status: "succeeded" }));

    expect(lates).toEqual([]);
    await gateway.close();
  });

  it("is left alone by an acknowledgement that names another client's command or another session's declaration", async () => {
    const timers = manualTimers();
    const gateway = new ClientGatewayService({ commandTimeoutMs: 60_000, reconcileAnswerMs: 5, startTimer: timers.startTimer });
    const client = await pair(gateway, "extension.1", [ANSWERS]);
    const other = await pair(gateway, "extension.other", [ANSWERS]);
    const mine = gateway.executeAction(client.sessionId, { lasting: true, actionType: "example.press" });
    const theirs = gateway.executeAction(other.sessionId, { lasting: true, actionType: "example.press" });
    timers.fire(mine.commandId);
    timers.fire(theirs.commandId);
    await expect(mine.result).resolves.toMatchObject({ status: "timed_out" });
    await expect(theirs.result).resolves.toMatchObject({ status: "timed_out" });
    await waitFor(() => client.of("server.retire_commands").length > 0 && other.of("server.retire_commands").length > 0);
    const lates = listen(gateway);

    await gateway.receive(client.sessionId, message("client.commands_forgotten", { retired: [mine.commandId, theirs.commandId], reporting: [] }));
    await gateway.receive(client.sessionId, message("client.commands_forgotten", { declarationSessionId: other.sessionId, reporting: [] }));
    await gateway.receive(client.sessionId, message("client.action_result", { commandId: mine.commandId, status: "succeeded" }));
    await gateway.receive(other.sessionId, message("client.action_result", { commandId: theirs.commandId, status: "succeeded" }));

    expect(lates.map((late) => late.commandId)).toEqual([mine.commandId, theirs.commandId]);
    expect(gateway.snapshot().auditLog.filter((entry) => entry.type === "command.forgotten_refused")).toHaveLength(2);
    await gateway.close();
  });
});

type Client = {
  sessionId: string;
  of<T extends ClientGatewayServerMessage["type"]>(type: T): Extract<ClientGatewayServerMessage, { type: T }>[];
};

/** Answer waits that run out only when the test says so. */
function manualTimers(): { startTimer: (wait: ClientGatewayTimedWait, delayMs: number, fire: () => void) => { cancel(): void }; fire(commandId: string): void } {
  const waiting = new Map<string, () => void>();
  return {
    startTimer: (wait, _delayMs, fire) => {
      waiting.set(wait.commandId, fire);
      return { cancel: () => { waiting.delete(wait.commandId); } };
    },
    fire: (commandId) => {
      const fire = waiting.get(commandId);
      waiting.delete(commandId);
      fire?.();
    }
  };
}

/** Another session connects and ends, so a registry keeping one ended session drops the oldest. */
function pushOutOneEndedSession(gateway: ClientGatewayService): void {
  const passing = gateway.connect({ socket: { send: () => undefined } });
  gateway.disconnect(passing.sessionId, "socket closed");
}

function listen(gateway: ClientGatewayService): ClientGatewayLateActionResult[] {
  const lates: ClientGatewayLateActionResult[] = [];
  gateway.onLateActionResult((late) => { lates.push(late); });
  return lates;
}

async function pair(gateway: ClientGatewayService, clientId: string, capabilities: ClientGatewayCapability[]): Promise<Client> {
  const sent: ClientGatewayServerMessage[] = [];
  const send = (raw: string) => {
    const outgoing = JSON.parse(raw) as ClientGatewayServerMessage;
    sent.push(outgoing);
    pairedCredentials.keep(gateway, clientId, outgoing);
  };
  const session = gateway.connect({ socket: { send } });
  await gateway.receive(session.sessionId, message("client.hello", { clientId, clientType: "extension", name: clientId, capabilities, ...pairedCredentials.hello(gateway, clientId) }));
  const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === session.sessionId);
  if (pairing) await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "user.forgotten" });
  return {
    sessionId: session.sessionId,
    of: <T extends ClientGatewayServerMessage["type"]>(type: T) => sent.filter((item): item is Extract<ClientGatewayServerMessage, { type: T }> => item.type === type)
  };
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let tries = 0; tries < 400 && !condition(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 1));
}

function message<TType extends ClientGatewayClientMessage["type"]>(type: TType, payload: Extract<ClientGatewayClientMessage, { type: TType }>["payload"]): Extract<ClientGatewayClientMessage, { type: TType }> {
  return { id: `message.${Math.random().toString(36).slice(2)}`, type, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), payload } as Extract<ClientGatewayClientMessage, { type: TType }>;
}
