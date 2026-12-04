// @fluxiq-test-group real-sql
// The command-context broker over a FluxNode run's stored runtime session and the project's real SQL ledger. The session is the one a
// held FluxNode run's attempt keeps (`../../fluxnode/tests/harness/fluxnode-harness.ts`), live while the run is held and ended when the run is
// stopped; it was a queued session of the removed `startRuntimeSession` and a cancelled one of `cancelRuntimeSession`.
import { afterEach, describe, expect, it, vi } from "vitest";
import { CLIENT_GATEWAY_PROTOCOL_VERSION, ClientGatewayCommandContext, ClientGatewayService, type ClientGatewayClientMessage } from "../../../../../client-gateway/index.ts";
import { ClientGatewayCommandLedgerController as Rules, type ClientGatewayCommandClaim } from "../../../../../client-gateway/service/command-ledger/index.ts";
import { AutomationStudioProjectCommandLedgerStore } from "../../../../persistence/automation/project/index.ts";
import { AutomationStudioCommandContextController } from "../index.ts";
import { fluxNodeHarness, type HeldRun } from "../../fluxnode/tests/harness/fluxnode-harness.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

type Owner = { projectId: string; runId: string; flowId: string; invocationId: string; attemptId: string; effectOrdinal: number };

/** A FluxNode run held while the broker is read, and the owner of its stored session. */
async function fixture(operation: (h: Awaited<ReturnType<typeof fluxNodeHarness>>, owner: Owner, held: HeldRun) => Promise<void>): Promise<void> {
  const h = await fluxNodeHarness(cleanups);
  const held = await h.hold();
  try {
    const session = await held.session();
    await operation(h, { projectId: held.projectId, runId: session.runId, flowId: session.flowId, invocationId: "invoke.1", attemptId: "node.attempt.1", effectOrdinal: 0 }, held);
  } finally {
    await held.cancel();
  }
}

/** The service's own gateway composition for a context: the program's resolver is the broker's. */
function gatewayOver(h: Awaited<ReturnType<typeof fluxNodeHarness>>): ClientGatewayService {
  const gateway = new ClientGatewayService({ resolveCommandLedger: (context) => h.service.commandContexts.resolve(context) });
  cleanups.push(async () => { await gateway.close(); });
  return gateway;
}

async function pair(gateway: ClientGatewayService, sends: unknown[]): Promise<string> {
  const client = gateway.connect({
    socket: {
      send: (raw) => {
        const message = JSON.parse(raw);
        if (message.type === "server.execute_action") sends.push(message);
      }
    }
  });
  await gateway.receive(client.sessionId, { id: "hello", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.hello", payload: { clientId: "synthetic.client", clientType: "extension", capabilities: [] } });
  await gateway.approvePairing(gateway.snapshot().pairings[0]!.pairingCode, { approvedByUserId: "synthetic.user" });
  gateway.clearOutbound(client.sessionId);
  return client.sessionId;
}

function ack(commandId: string): ClientGatewayClientMessage {
  return { id: "ack", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.action_result", payload: { commandId, status: "succeeded", payload: { items: ["synthetic"] } } };
}

describe("a FluxNode run's stored session, the private project pool and the production gateway composition", () => {
  it("uses production resolver and real SQL claim before socket and commits exact receipt before public result/event", async () => fixture(async (h, owner) => {
    const broker = h.service.commandContexts, gateway = gatewayOver(h);
    const context = await broker.issue(owner), inspected = await broker.resolve(context);
    expect(inspected.ledger).toBeInstanceOf(AutomationStudioProjectCommandLedgerStore);
    const command = { actionType: "synthetic.action", lasting: true, parameters: { every: [1, 2] } }, sends: unknown[] = [], sessionId = await pair(gateway, sends);
    let claimCommittedBeforeSend = false;
    const ready = gateway.snapshot().sessions.find((session) => session.sessionId === sessionId)!;
    const claim: ClientGatewayCommandClaim = { binding: { schemaVersion: "gateway_command.v1", ...owner, commandId: Rules.commandId(owner), clientId: ready.clientId, sessionId }, requestDigest: Rules.digest(command) };
    const originalResolve = broker.resolve.bind(broker);
    vi.spyOn(broker, "resolve").mockImplementation(async (issued) => {
      const lease = await originalResolve(issued), original = lease.ledger.claim.bind(lease.ledger);
      vi.spyOn(lease.ledger, "claim").mockImplementation(async (input) => {
        const result = await original(input);
        if (result.sendAllowed) {
          expect((await inspected.ledger.read(claim))?.state).toBe("pending");
          claimCommittedBeforeSend = true;
        }
        return result;
      });
      return lease;
    });
    const response = gateway.executeAction(sessionId, command, { context });
    const deadline = Date.now() + 3000;
    while (sends.length === 0) {
      if (Date.now() > deadline) throw new Error("Owned gateway SQL claim/send deadline");
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    expect(claimCommittedBeforeSend).toBe(true);
    let eventCommitted = false;
    gateway.onEvent(async (event) => {
      if (event.type === "client.action_result") {
        expect((await inspected.ledger.read(claim))?.state).toBe("committed");
        eventCommitted = true;
      }
    });
    const resultMessage = ack(response.commandId);
    await gateway.receive(sessionId, resultMessage);
    const result = await response.result;
    expect(result).toMatchObject({ status: "completed", result: { status: "succeeded" }, receipt: { resultDigest: Rules.digest(resultMessage.payload) } });
    expect(eventCommitted).toBe(true);
    expect(await gateway.executeAction(sessionId, command, { context }).result).toMatchObject({ status: "result_unavailable" });
    expect(sends).toHaveLength(1);
    await inspected.close();
  }));

  it("refuses forged/foreign/root-mismatched/terminal stored contexts and missing SQL before send", async () => fixture(async (h, owner, held) => {
    const broker = h.service.commandContexts, gateway = gatewayOver(h), context = await broker.issue(owner), sends: unknown[] = [], sessionId = await pair(gateway, sends);
    await expect(broker.resolve(ClientGatewayCommandContext.issue(owner))).rejects.toThrow("stale_or_foreign_owner");
    await expect(broker.issue({ ...owner, projectId: "unknown.project" })).rejects.toThrow();
    await expect(broker.issue({ ...owner, flowId: "other.root" })).rejects.toThrow("invalid_stored_session");
    expect(() => gateway.executeAction(sessionId, { lasting: true, actionType: "synthetic.action" }, { context: JSON.parse(JSON.stringify(context)) })).toThrow("not_issued");
    await held.cancel();
    await expect(gateway.executeAction(sessionId, { lasting: true, actionType: "synthetic.action" }, { context }).result).rejects.toThrow("invalid_stored_session");
    await expect(broker.issue(owner)).rejects.toThrow("invalid_stored_session");
    expect(sends).toHaveLength(0);
    const missing = new AutomationStudioCommandContextController({ getRuntimeSession: async () => null });
    await expect(missing.issue(owner)).rejects.toThrow("storage_unavailable");
    await missing.close();
  }));

  it("cancellation during actual SQL lease opening invalidates context and closes the opened store", async () => fixture(async (h, owner, held) => {
    const broker = h.service.commandContexts, context = await broker.issue(owner), original = AutomationStudioProjectCommandLedgerStore.open;
    let closed = 0;
    vi.spyOn(AutomationStudioProjectCommandLedgerStore, "open").mockImplementation(async (input) => {
      const store = await original(input), close = store.close.bind(store);
      vi.spyOn(store, "close").mockImplementation(async () => {
        closed++;
        await close();
      });
      await held.cancel();
      return store;
    });
    await expect(broker.resolve(context)).rejects.toThrow("invalid_stored_session");
    expect(closed).toBe(1);
  }));
});
