// A durable (required-mode) command whose answer never came is reconciled by
// command id before its ledger entry is called unknown (state-aware recovery
// plan, C8 and B3), exactly as an ordinary command is
// (`reconcile-by-command.test.ts`): a kept result is its answer, `not_seen` a
// failure that did nothing, and anything uncertain stays `outcome_unknown`
// with the ledger `unknown` and the required context told to stop.

import { describe, expect, it, vi } from "vitest";
import { jsonText, type JsonObject } from "@fluxiq/contracts/core";
import {
  CLIENT_GATEWAY_PROTOCOL_VERSION,
  ClientGatewayService,
  type ClientGatewayCapability,
  type ClientGatewayClientMessage,
  type ClientGatewayReconcileAnswer,
  type ClientGatewayServerMessage
} from "../index.ts";
import { pairedCredentials } from "./paired-credentials.ts";
import {
  ClientGatewayCommandContext as Context,
  ClientGatewayCommandLedgerController as Rules,
  ClientGatewayCommandOutcome as Outcome,
  ClientGatewayCommandUnsentRefusal as Unsent,
  type ClientGatewayCommandLedgerPort,
  type ClientGatewayCommandRecord
} from "../service/command-ledger/index.ts";

const ANSWERS: ClientGatewayCapability = { id: "example.reconcile", kind: "action", metadata: { answersReconcile: true } };
const owner = { projectId: "project.1", runId: "run.1", flowId: "flow.1", invocationId: "invoke.1", attemptId: "node.attempt.1", effectOrdinal: 0 };
const pressed = { status: "succeeded" as const, message: "pressed", payload: { pressed: true } };
const AMBIGUOUS = { category: "ambiguous_or_unknown" as const, code: "example.action.unknown", retryable: false, stage: "execution" as const, effect: "ambiguous" as const };
const UNACTED = { category: "action_failed" as const, code: "example.transport.transient", retryable: true, stage: "execution" as const, effect: "unacted" as const };

type Responder = (commandId: string) => Omit<ClientGatewayReconcileAnswer, "commandId"> | undefined;

describe("a durable command whose answer never came", () => {
  it("landed: is completed from the kept result, its receipt committed, and is never sent again", async () => {
    const run = await durable((commandId) => ({ state: "landed", result: { commandId, ...pressed } }));

    const outcome = await run.response.result;

    expect(outcome).toMatchObject({ status: "completed", result: { status: "succeeded", payload: { pressed: true }, metadata: { reconciled: "landed" } }, receipt: { status: "succeeded" } });
    expect(run.ledger.saved()?.state).toBe("committed");
    expect(run.observer.completed).toHaveBeenCalledTimes(1);
    expect(run.observer.uncertain).not.toHaveBeenCalled();
    expect(sends(run.sent)).toBe(1);
    expect(run.gateway.snapshot().auditLog.find((entry) => entry.type === "command.reconciled")?.metadata).toMatchObject({ commandId: run.response.commandId, state: "landed", durable: true });
    await run.gateway.close();
  });

  it("not_seen: is completed as a failure that did nothing, so a new attempt may follow", async () => {
    const run = await durable(() => ({ state: "not_seen" }));

    const outcome = await run.response.result;

    expect(outcome).toMatchObject({
      status: "completed",
      result: { status: "failed", failure: { code: "client_gateway.command_not_seen", retryable: true, effect: "unacted" }, payload: { status: "not_seen" } },
      receipt: { status: "failed", failureClass: "action_failed" }
    });
    expect(run.ledger.saved()?.state).toBe("committed");
    expect(run.observer.uncertain).not.toHaveBeenCalled();
    expect(sends(run.sent)).toBe(1);
    await run.gateway.close();
  });

  it("unknown: stays outcome_unknown, the ledger unknown and the required context stopped", async () => {
    const run = await durable(() => ({ state: "unknown" }));

    await expect(run.response.result).resolves.toEqual({ status: "outcome_unknown" });
    expect(run.ledger.saved()).toMatchObject({ state: "unknown", receipt: null });
    expect(run.observer.uncertain).toHaveBeenCalledTimes(1);
    expect(run.observer.completed).not.toHaveBeenCalled();
    expect(sends(run.sent)).toBe(1);
    await run.gateway.close();
  });

  it("a kept result that is itself an interrupted lasting act stays outcome_unknown", async () => {
    const run = await durable((commandId) => ({ state: "landed", result: { commandId, status: "interrupted", payload: { status: "interrupted" }, failure: AMBIGUOUS } }));

    await expect(run.response.result).resolves.toEqual({ status: "outcome_unknown" });
    expect(run.ledger.saved()?.state).toBe("unknown");
    expect(run.observer.uncertain).toHaveBeenCalledTimes(1);
    await run.gateway.close();
  });

  it("the client's own answer, arriving while it is being asked, wins", async () => {
    let run!: Awaited<ReturnType<typeof durable>>;
    run = await durable((commandId) => {
      void run.gateway.receive(run.sessionId, message("client.action_result", { commandId, status: "failed", message: "its own answer" }));
      return undefined;
    });

    await expect(run.response.result).resolves.toMatchObject({ status: "completed", result: { status: "failed", message: "its own answer" } });
    expect(run.observer.uncertain).not.toHaveBeenCalled();
    await run.gateway.close();
  });

  it("a dropped session of a client that answers waits for it to come back and asks it there", async () => {
    const run = await durable(() => undefined, 60);
    await waitFor(() => sends(run.sent) === 1);
    run.gateway.disconnect(run.sessionId, "worker restarted");
    const kept = { status: "interrupted" as const, payload: { status: "interrupted" }, failure: UNACTED };
    const reconnected = await pairClient(run.gateway, "extension.1", [ANSWERS], (commandId) => ({ state: "landed", result: { commandId, ...kept } }));

    const outcome = await run.response.result;

    expect(outcome).toMatchObject({ status: "completed", result: { status: "failed", failure: { effect: "unacted" } }, receipt: { sessionId: run.sessionId } });
    expect(run.gateway.outbound(reconnected).map((item) => item.type)).toContain("server.reconcile_command");
    expect(sends(run.sent)).toBe(1);
    await run.gateway.close();
  });

  it("unknown for an act its client says cannot last: stays outcome_unknown all the same", async () => {
    const run = await durable(() => ({ state: "unknown", lasting: false }));

    await expect(run.response.result).resolves.toEqual({ status: "outcome_unknown" });
    expect(run.ledger.saved()?.state).toBe("unknown");
    expect(run.observer.uncertain).toHaveBeenCalledTimes(1);
    await run.gateway.close();
  });

  it("tells its client the command is settled for good once its outcome is decided, uncertain included", async () => {
    const run = await durable(() => ({ state: "unknown" }));

    await expect(run.response.result).resolves.toEqual({ status: "outcome_unknown" });
    await waitFor(() => run.gateway.outbound(run.sessionId).some((item) => item.type === "server.retire_commands"));
    expect(run.gateway.outbound(run.sessionId).filter((item) => item.type === "server.retire_commands").map((item) => item.payload)).toEqual([{ commandIds: [run.response.commandId] }]);
    await run.gateway.close();
  });

  it.each([true, false])("stays outcome_unknown whatever its client says of the act (sent as lasting: %s)", async (lasting) => {
    for (const answer of [() => ({ state: "unknown", lasting: false }) as const, (commandId: string) => ({ state: "landed", result: { commandId, status: "interrupted", failure: UNACTED } }) as const]) {
      const run = await durable(answer, 20, [ANSWERS], lasting);
      await expect(run.response.result).resolves.toEqual({ status: "outcome_unknown" });
      expect(run.ledger.saved()?.state).toBe("unknown");
      expect(sends(run.sent)).toBe(1);
      await run.gateway.close();
    }
  });

  it("sent as one that cannot last: stays outcome_unknown however its answer is lost", async () => {
    const nothingKnown = { status: "outcome_unknown" };
    const unknown = await durable(() => ({ state: "unknown" }), 20, [ANSWERS], false);
    await expect(unknown.response.result).resolves.toEqual(nothingKnown);
    const asksNobody = await durable(() => undefined, 20, [], false);
    await expect(asksNobody.response.result).resolves.toEqual(nothingKnown);
    const dropped = await durable(() => undefined, 60_000, [], false);
    await waitFor(() => sends(dropped.sent) === 1);
    dropped.gateway.disconnect(dropped.sessionId, "socket closed");
    await expect(dropped.response.result).resolves.toEqual(nothingKnown);
    const said = await durable(() => undefined, 60_000, [ANSWERS], false);
    await waitFor(() => sends(said.sent) === 1);
    await said.gateway.receive(said.sessionId, message("client.action_result", { commandId: said.response.commandId, status: "unknown" }));
    await expect(said.response.result).resolves.toEqual(nothingKnown);
    for (const run of [unknown, asksNobody, dropped, said]) {
      expect(run.ledger.saved()?.state).toBe("unknown");
      expect(run.observer.completed).not.toHaveBeenCalled();
      expect(sends(run.sent)).toBe(1);
      await run.gateway.close();
    }
  });

  it("whose answer came and could not be taken is outcome_unknown, and is not left waiting", async () => {
    const run = await durable(() => undefined, 60_000);
    await waitFor(() => sends(run.sent) === 1);
    vi.spyOn((run.gateway as unknown as { commands: { captures: { settled(): Promise<unknown> } } }).commands.captures, "settled").mockRejectedValueOnce(new Error("storage.unavailable"));
    await expect(run.gateway.receive(run.sessionId, message("client.action_result", { commandId: run.response.commandId, status: "succeeded" }))).rejects.toThrow("storage.unavailable");
    await expect(run.response.result).resolves.toEqual({ status: "outcome_unknown" });
    expect(run.ledger.saved()?.state).toBe("unknown");
    await run.gateway.close();
  });

  it("refuses a command whose `lasting` is no boolean before anything is sent", async () => {
    await expect(durable(() => undefined, 20, [ANSWERS], "no" as unknown as boolean)).rejects.toThrow("durable_command.invalid_command");
  });

  it.each([1_000, 10_000])("an answer nested %i deep is completed whole, its receipt committed", async (levels) => {
    const run = await durable(() => undefined, 60_000);
    await waitFor(() => sends(run.sent) === 1);
    let view: JsonObject = { said: "inner" };
    for (let level = 1; level < levels; level += 1) view = { at: [view] };
    await run.gateway.receiveRaw(run.sessionId, jsonText(message("client.action_result", { commandId: run.response.commandId, status: "succeeded", payload: { view } })));
    const outcome = await run.response.result;
    expect(outcome).toMatchObject({ status: "completed", receipt: { status: "succeeded" } });
    expect(outcome.status === "completed" && jsonText(outcome.result.payload) === jsonText({ view })).toBe(true);
    expect(run.ledger.saved()?.state).toBe("committed");
    expect(run.observer.uncertain).not.toHaveBeenCalled();
    await run.gateway.close();
  });

  it("a dropped session of a client that never said it answers is unknown at once, as before", async () => {
    const run = await durable(() => ({ state: "not_seen" }), 60_000, []);
    await waitFor(() => sends(run.sent) === 1);
    run.gateway.disconnect(run.sessionId, "socket closed");

    await expect(run.response.result).resolves.toEqual({ status: "outcome_unknown" });
    expect(run.ledger.saved()?.state).toBe("unknown");
    expect(run.sent.map((item) => item.type)).toEqual(["server.execute_action"]);
    await run.gateway.close();
  });
});


async function durable(responder: Responder, commandTimeoutMs = 20, capabilities: ClientGatewayCapability[] = [ANSWERS], lasting?: boolean) {
  const ledger = memory();
  const context = Context.issue(owner);
  const observer = { completed: vi.fn(async () => undefined), uncertain: vi.fn(async () => undefined) };
  Outcome.require(context, observer);
  const gateway = new ClientGatewayService({ commandTimeoutMs, reconcileAnswerMs: 30, resolveCommandLedger: async () => ({ ledger: ledger.port, outcomeObserver: observer, close: async () => undefined }) });
  const sent: ClientGatewayServerMessage[] = [];
  const sessionId = await pairClient(gateway, "extension.1", capabilities, responder, sent);
  const response = gateway.executeAction(sessionId, { actionType: "example.press", ...(lasting === undefined ? {} : { lasting }) }, { context });
  return { gateway, sessionId, sent, ledger, observer, response };
}

function memory(): { port: ClientGatewayCommandLedgerPort; saved(): ClientGatewayCommandRecord | null } {
  let saved: ClientGatewayCommandRecord | null = null;
  const port: ClientGatewayCommandLedgerPort = {
    claim: async (claim) => {
      const sendAllowed = saved === null;
      saved ??= { claim: structuredClone(claim), claimedAt: Date.now(), state: "pending", receipt: null, committedAt: null, unknownReason: null };
      Rules.validateRecord(claim, saved);
      return { sendAllowed, record: saved };
    },
    commitReceipt: async (claim, receipt) => {
      if (!saved) throw new Error("missing");
      saved = { ...saved, claim, state: "committed", receipt, committedAt: Date.now(), unknownReason: null };
      return saved;
    },
    markUnknown: async (_claim, reason) => {
      if (!saved) throw new Error("missing");
      if (saved.state !== "committed") saved = { ...saved, state: "unknown", unknownReason: reason };
      return saved;
    },
    read: async () => saved,
    refuseUnsent: async (claim, proof) => {
      if (!saved || saved.state !== "pending") throw new Error("not pending");
      saved = { ...saved, state: "refused_unsent", refusal: { ...Unsent.read(proof, claim) } };
      return saved;
    }
  };
  return { port, saved: () => saved };
}

/** A paired client whose socket answers each reconcile question with `responder`. */
async function pairClient(gateway: ClientGatewayService, clientId: string, capabilities: ClientGatewayCapability[], responder: Responder, sent: ClientGatewayServerMessage[] = []): Promise<string> {
  let sessionId = "";
  const socket = {
    send: (raw: string) => {
      const outgoing = JSON.parse(raw) as ClientGatewayServerMessage;
      pairedCredentials.keep(gateway, clientId, outgoing);
      if (outgoing.type !== "server.reconcile_command" && outgoing.type !== "server.execute_action") return;
      sent.push(outgoing);
      if (outgoing.type !== "server.reconcile_command") return;
      const commandId = outgoing.payload.commandId;
      const answer = responder(commandId);
      if (answer) setTimeout(() => void gateway.receive(sessionId, message("client.reconcile_result", { commandId, ...answer })), 1);
    }
  };
  const session = gateway.connect({ socket });
  sessionId = session.sessionId;
  await gateway.receive(sessionId, message("client.hello", { clientId, clientType: "extension", name: clientId, capabilities, ...pairedCredentials.hello(gateway, clientId) }));
  const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === sessionId);
  if (pairing) await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "user.reconcile" });
  gateway.clearOutbound(sessionId);
  return sessionId;
}

function sends(messages: readonly ClientGatewayServerMessage[]): number {
  return messages.filter((item) => item.type === "server.execute_action").length;
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let tries = 0; tries < 200 && !condition(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 1));
}

function message<TType extends ClientGatewayClientMessage["type"]>(type: TType, payload: Extract<ClientGatewayClientMessage, { type: TType }>["payload"]): Extract<ClientGatewayClientMessage, { type: TType }> {
  return { id: `${type}.${Math.random()}`, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type, payload } as Extract<ClientGatewayClientMessage, { type: TType }>;
}
