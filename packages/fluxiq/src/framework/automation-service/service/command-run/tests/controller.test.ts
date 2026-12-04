// @fluxiq-test-group real-sql
// The command-run controller over a FluxNode run's stored root session, the project's real SQLite ledger and the gateway. The root session
// is the one a held FluxNode run keeps (`../../fluxnode/tests/harness/fluxnode-harness.ts`): it stood in for `startRuntimeSession`'s queued session
// and `cancelRuntimeSession`'s terminal one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClientGatewayCommandLedgerController as Rules, ClientGatewayCommandOutcome as Outcome, ClientGatewayCommandContext, clientGatewayCommandResultDigest, type ClientGatewayCommandClaim } from "../../../../../client-gateway/service/command-ledger/index.ts";
import { ClientGatewayService, CLIENT_GATEWAY_PROTOCOL_VERSION } from "../../../../../client-gateway/index.ts";
import { AutomationStudioProjectCommandLedgerStore as Store, type AutomationStudioProjectDatabasePool } from "../../../../persistence/automation/project/index.ts";
import { AutomationStudioCommandRunController as Controller, AutomationStudioCommandRunScope, type AutomationStudioCommandRunOwner, type AutomationStudioCommandExecutorOwner, type AutomationStudioCommandEffectProvenance } from "../index.ts";
import { fluxNodeHarness, type HeldRun } from "../../fluxnode/tests/harness/fluxnode-harness.ts";

vi.setConfig({ testTimeout: 180_000 });

type Lane = Awaited<ReturnType<typeof fluxNodeHarness>>;
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const poolOf = (lane: Lane) => (lane.service as unknown as { projectDatabasePool: AutomationStudioProjectDatabasePool }).projectDatabasePool;

async function fixture(operation: (controller: Controller, lane: Lane, owner: AutomationStudioCommandRunOwner, held: HeldRun) => Promise<void>, expectedCloseFailure = false) {
  const lane = await fluxNodeHarness(cleanups);
  const held = await lane.hold();
  const controller = new Controller({ pool: poolOf(lane), getRuntimeSession: (projectId, runId) => lane.service.getRuntimeSession(projectId, runId) });
  try {
    const session = await held.session();
    await operation(controller, lane, { projectId: held.projectId, runId: session.runId, rootFlowId: session.flowId }, held);
  } finally {
    vi.restoreAllMocks();
    const closed = await Promise.allSettled([controller.close()]);
    await held.cancel();
    if (expectedCloseFailure) expect(closed[0]).toMatchObject({ status: "rejected", reason: { message: "command_run.close_failed" } });
    else if (closed[0]?.status === "rejected") throw closed[0].reason;
  }
}
function claim(owner: AutomationStudioCommandRunOwner, invocationId = "invoke.1"): ClientGatewayCommandClaim {
  const binding = { projectId: owner.projectId, runId: owner.runId, flowId: owner.rootFlowId, invocationId, attemptId: "node.attempt.1", effectOrdinal: 0 };
  return { binding: { schemaVersion: "gateway_command.v1", ...binding, commandId: Rules.commandId(binding), clientId: "synthetic.client", sessionId: "synthetic.session" }, requestDigest: Rules.digest({ items: ["synthetic"] }) };
}
function receipt(input: ClientGatewayCommandClaim) {
  return { schemaVersion: "gateway_command_receipt.v1" as const, commandId: input.binding.commandId, requestDigest: input.requestDigest, clientId: input.binding.clientId, sessionId: input.binding.sessionId, status: "succeeded" as const, receivedAt: Date.now(), resultDigest: Rules.digest({ value: "synthetic" }), redaction: "receipt_only" as const };
}
async function consumedFixture(operation: (h: { controller: Controller; scope: AutomationStudioCommandRunScope; owner: AutomationStudioCommandRunOwner; issue(ordinal: number): { capability: object; consumer: object }; handled(capability: object, context: ClientGatewayCommandContext): void; gateway: ClientGatewayService; sessionId: string; sends: string[]; finish(context: ClientGatewayCommandContext): Promise<void>; lane: Lane; held: HeldRun }) => Promise<void>) {
  await fixture(async (_closed, lane, owner, held) => {
    const facts = new WeakMap<object, { provenance: AutomationStudioCommandEffectProvenance; handled: WeakSet<ClientGatewayCommandContext>; witness: object }>();
    const executorOwner: AutomationStudioCommandExecutorOwner = {
      inspectEffect: (cap) => facts.get(cap)?.provenance ?? null,
      authorizeHandling: (consumer, cap, context) => {
        const value = facts.get(cap);
        return value && value.provenance.consumer === consumer && value.handled.has(context) ? value.witness : null;
      }
    };
    const controller = new Controller({ pool: poolOf(lane), executorOwner, getRuntimeSession: (projectId, runId) => lane.service.getRuntimeSession(projectId, runId) }), scope = await controller.open(owner), sends: string[] = [];
    const gateway = new ClientGatewayService({ resolveCommandLedger: (context) => controller.resolve(context) }), session = gateway.connect({ socket: { send: (raw) => { if (JSON.parse(raw).type === "server.execute_action") sends.push(raw); } } });
    await gateway.receive(session.sessionId, { id: "hello", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.hello", payload: { clientId: "synthetic.client", clientType: "extension", capabilities: [] } });
    const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === session.sessionId)!;
    await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "synthetic.user" });
    const issue = (ordinal: number) => {
      const capability = Object.freeze({}), consumer = Object.freeze({});
      facts.set(capability, { provenance: { scope, consumer, nodeId: "synthetic.node", executingFlowId: "synthetic.child", executingFlowDigest: Rules.digest({ synthetic: "child" }), invocationId: "synthetic.invocation", attemptId: "synthetic.attempt", effectOrdinal: ordinal }, handled: new WeakSet(), witness: Object.freeze({}) });
      return { capability, consumer };
    };
    const sent = async (count: number): Promise<void> => { for (let i = 0; i < 100 && sends.length < count; i++) await new Promise((resolve) => setTimeout(resolve, 5)); };
    const finish = async (context: ClientGatewayCommandContext) => {
      const response = gateway.executeAction(session.sessionId, { lasting: true, actionType: "synthetic.action", parameters: { items: [1, 2] } }, { context });
      await sent(1);
      const lease = await controller.resolve(context);
      const command = sends.map((raw) => JSON.parse(raw)).find((item) => item.payload.commandId === response.commandId);
      expect(command).toBeDefined();
      expect(lease.outcomeObserver).toBe(Outcome.observer(context));
      await gateway.receive(session.sessionId, { id: `ack.${sends.length}`, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.action_result", payload: { commandId: response.commandId, status: "succeeded", payload: { records: ["synthetic"] } } });
      expect((await response.result).status).toBe("completed");
    };
    try {
      await operation({ controller, scope, owner, issue, handled: (cap, context) => facts.get(cap)!.handled.add(context), gateway, sessionId: session.sessionId, sends, finish, lane, held });
    } finally {
      await gateway.close();
      await controller.close();
    }
  });
}
const waitSends = async (sends: string[], count = 1): Promise<void> => { for (let i = 0; i < 100 && sends.length < count; i++) await new Promise((resolve) => setTimeout(resolve, 5)); };

describe("private consumed outcomes with the FluxNode run's SQLite and gateway", () => {
  it.each(["succeeded", "failed"] as const)("accepts a full large %s result through the actual receipt observer and consumption gate", async (status) => consumedFixture(async (h) => {
    const first = h.issue(0), context = await h.controller.issueEffect(h.scope, first.capability);
    const committed = vi.spyOn(Store.prototype, "commitReceipt");
    const response = h.gateway.executeAction(h.sessionId, { lasting: true, actionType: "synthetic.action" }, { context });
    await waitSends(h.sends);
    const result = { commandId: response.commandId, status, payload: { snapshot: { text: "actual observer evidence ".repeat(16_000) } }, ...(status === "failed" ? { failure: { category: "target_not_found" as const, code: "example.target.not_found", retryable: true, stage: "target_resolution" as const } } : {}) };
    expect(Buffer.byteLength(JSON.stringify(result))).toBeGreaterThan(Rules.HASH_LIMIT_BYTES);
    await h.gateway.receive(h.sessionId, { id: "large.ack", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.action_result", payload: result });
    const completed = await response.result;
    expect(completed).toMatchObject({ status: "completed", result: { status } });
    if (completed.status !== "completed") throw new Error("Expected required observer receipt.");
    expect(completed.receipt.resultDigest).toBe(clientGatewayCommandResultDigest(result));
    expect(h.controller.receipted(context)).toBe(true);
    expect(committed).toHaveBeenCalledTimes(1);
    h.handled(first.capability, context);
    await h.controller.consume(first.consumer, context);
    await h.controller.checkpoint(h.scope);
    expect(h.sends).toHaveLength(1);
  }));

  it("manual observer call with exact committed receipt/result JSON cannot mint the initial ticket", async () => consumedFixture(async (h) => {
    const first = h.issue(0), context = await h.controller.issueEffect(h.scope, first.capability), original = Store.prototype.commitReceipt;
    let release!: () => void, committed!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; }), ready = new Promise<void>((resolve) => { committed = resolve; });
    vi.spyOn(Store.prototype, "commitReceipt").mockImplementation(async function (this: Store, input, ack) {
      const result = await original.call(this, input, ack);
      committed();
      await gate;
      return result;
    });
    const response = h.gateway.executeAction(h.sessionId, { lasting: true, actionType: "synthetic.action" }, { context });
    await waitSends(h.sends);
    const parsed = { commandId: response.commandId, status: "succeeded" as const, payload: { records: ["synthetic"] } }, receive = h.gateway.receive(h.sessionId, { id: "held.ack", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.action_result", payload: parsed });
    await ready;
    const exact = { binding: { schemaVersion: "gateway_command.v1" as const, ...ClientGatewayCommandContext.owner(context), commandId: response.commandId, clientId: "synthetic.client", sessionId: h.sessionId }, requestDigest: Rules.digest({ lasting: true, actionType: "synthetic.action" }) }, record = await h.controller.read(h.scope, exact);
    expect(record?.state).toBe("committed");
    try {
      await expect(Outcome.observer(context)!.completed({ context, claim: exact, receipt: structuredClone(record!.receipt), result: structuredClone(parsed) })).rejects.toThrow("foreign_completion_proof");
    } finally {
      release();
      await receive;
    }
    expect(await response.result).toEqual({ status: "outcome_unknown" });
    h.handled(first.capability, context);
    await expect(h.controller.consume(first.consumer, context)).rejects.toThrow();
    await expect(h.controller.checkpoint(h.scope)).rejects.toThrow();
    expect(h.sends).toHaveLength(1);
  }));

  it("permits a second distinct effect only after a genuine live proof and private post-handling witness", async () => consumedFixture(async (h) => {
    const first = h.issue(0), context = await h.controller.issueEffect(h.scope, first.capability);
    await h.finish(context);
    h.handled(first.capability, context);
    await h.controller.consume(first.consumer, context);
    await h.controller.checkpoint(h.scope);
    const second = h.issue(1), next = await h.controller.issueEffect(h.scope, second.capability);
    const response = h.gateway.executeAction(h.sessionId, { lasting: true, actionType: "synthetic.action" }, { context: next });
    await waitSends(h.sends, 2);
    await h.gateway.receive(h.sessionId, { id: "second.ack", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: Date.now(), type: "client.action_result", payload: { commandId: response.commandId, status: "succeeded" } });
    expect((await response.result).status).toBe("completed");
    h.handled(second.capability, next);
    await h.controller.consume(second.consumer, next);
    await h.controller.checkpoint(h.scope);
    expect(h.sends).toHaveLength(2);
    const reconstructed = new Controller({ pool: poolOf(h.lane), getRuntimeSession: (projectId, runId) => h.lane.service.getRuntimeSession(projectId, runId) });
    try { await expect(reconstructed.open(h.owner)).rejects.toThrow("prior_run_claim"); } finally { await reconstructed.close(); }
  }));

  it.each(["missing_handling", "copied_consumer", "duplicate_consumption", "second_unconsumed", "counterfeit_completion", "receipt_only_replay", "terminal_after_receipt"])("%s cannot clear the scope even with an actual matching committed receipt", async (kind) => consumedFixture(async (h) => {
    const first = h.issue(0), context = await h.controller.issueEffect(h.scope, first.capability);
    await h.finish(context);
    if (kind === "counterfeit_completion") {
      const observer = Outcome.observer(context)!, original = { binding: { schemaVersion: "gateway_command.v1" as const, ...ClientGatewayCommandContext.owner(context), commandId: Rules.commandId(ClientGatewayCommandContext.owner(context)), clientId: "synthetic.client", sessionId: h.sessionId }, requestDigest: Rules.digest({ lasting: true, actionType: "synthetic.action", parameters: { items: [1, 2] } }) }, record = await h.controller.read(h.scope, original);
      expect(record?.state).toBe("committed");
      await expect(observer.completed({ claim: original, receipt: structuredClone(record!.receipt), result: { commandId: original.binding.commandId, status: "succeeded", payload: { records: ["synthetic"] } } })).rejects.toThrow("foreign_completion_proof");
    } else if (kind === "receipt_only_replay") {
      const replay = h.gateway.executeAction(h.sessionId, { lasting: true, actionType: "synthetic.action", parameters: { items: [1, 2] } }, { context });
      expect(await replay.result).toEqual({ status: "outcome_unknown" });
      h.handled(first.capability, context);
      await expect(h.controller.consume(first.consumer, context)).rejects.toThrow();
    } else if (kind === "terminal_after_receipt") {
      await h.held.cancel();
      h.handled(first.capability, context);
      await expect(h.controller.consume(first.consumer, context)).rejects.toThrow();
    } else if (kind === "second_unconsumed") await expect(h.controller.issueEffect(h.scope, h.issue(1).capability)).rejects.toThrow("consumption_unsupported");
    else if (kind === "duplicate_consumption") {
      h.handled(first.capability, context);
      await h.controller.consume(first.consumer, context);
      await expect(h.controller.consume(first.consumer, context)).rejects.toThrow("unhandled_outcome");
    } else {
      if (kind === "copied_consumer") h.handled(first.capability, context);
      await expect(h.controller.consume(kind === "copied_consumer" ? { ...first.consumer } : first.consumer, context)).rejects.toThrow("unhandled_outcome");
    }
    await expect(h.controller.checkpoint(h.scope)).rejects.toThrow();
    expect(h.sends).toHaveLength(1);
  }));
});

describe("a FluxNode run's stored root session and its closed command run scope", () => {
  it("cannot reopen the identical run to bypass sticky uncertainty when a claim failed before durable insertion", async () => fixture(async (controller, _lane, owner, held) => {
    const scope = await controller.open(owner), input = claim(owner);
    vi.spyOn(Store.prototype, "claimForRun").mockRejectedValueOnce(new Error("synthetic.claim_unavailable"));
    await expect(controller.claim(scope, input)).rejects.toThrow("synthetic.claim_unavailable");
    await expect(controller.checkpoint(scope)).rejects.toThrow();
    expect(await controller.read(scope, input)).toBeNull();
    await expect(controller.open(owner)).rejects.toThrow("scope_already_issued");
    // The run ends: its root is terminal, so a reopen is refused for that. The case's second half (a new session started over the same
    // run id, which still refused with `scope_already_issued`) is not reachable: a FluxNode run's session id is never reused.
    await held.cancel();
    await expect(controller.open({ ...owner })).rejects.toThrow("invalid_stored_session");
    await controller.close(scope);
    await controller.close(scope);
    await expect(controller.open({ ...owner })).rejects.toThrow("invalid_stored_session");
  }));
  it("claims one actual command, never consumes supplied success receipts, refuses second key and reconstructed committed run", async () => fixture(async (controller, lane, owner) => {
    const scope = await controller.open(owner), input = claim(owner);
    await controller.checkpoint(scope);
    expect((await controller.claim(scope, input)).sendAllowed).toBe(true);
    await controller.commitReceipt(scope, input, receipt(input));
    await expect(controller.checkpoint(scope)).rejects.toThrow("consumption_unsupported");
    expect(() => controller.claim(scope, claim(owner, "invoke.2"))).toThrow("first_command_only");
    const replay = await controller.claim(scope, input);
    expect(replay.sendAllowed).toBe(false);
    expect(replay.record.state).toBe("committed");
    await expect(controller.open(owner)).rejects.toThrow("scope_already_issued");
    const reconstructed = new Controller({ pool: poolOf(lane), getRuntimeSession: (projectId, runId) => lane.service.getRuntimeSession(projectId, runId) });
    try { await expect(reconstructed.open(owner)).rejects.toThrow("prior_run_claim"); } finally { await reconstructed.close(); }
  }));
  it("refuses copied/foreign scopes, wrong root/project/run and unsupported IDs", async () => fixture(async (controller, _lane, owner) => {
    const scope = await controller.open(owner), input = claim(owner);
    for (const foreign of [JSON.parse(JSON.stringify(scope)), AutomationStudioCommandRunScope.create()]) expect(() => controller.claim(foreign, input)).toThrow("foreign_scope");
    const other = new Controller({ getRuntimeSession: async () => null });
    expect(() => other.claim(scope, input)).toThrow("foreign_scope");
    await other.close();
    expect(() => controller.claim(scope, claim({ ...owner, rootFlowId: "flow.child" }))).toThrow("claim_owner_conflict");
    await expect(controller.open({ ...owner, rootFlowId: "flow.wrong" })).rejects.toThrow("invalid_stored_session");
    expect(() => controller.open({ ...owner, runId: "unsupported/run" })).toThrow("invalid_owner_id");
    expect(() => controller.open({ ...owner, consumed: true } as typeof owner)).toThrow("invalid_open_options");
    expect(() => new Controller({ getRuntimeSession: async () => null }).open(owner)).toThrow("storage_unavailable");
  }));
  it.each(["abort", "terminal"])("keeps exact first reconciliation after %s but blocks continuation and another key", async (kind) => fixture(async (controller, _lane, owner, held) => {
    const abort = new AbortController(), scope = await controller.open({ ...owner, signal: abort.signal }), input = claim(owner);
    await controller.claim(scope, input);
    if (kind === "abort") abort.abort(); else await held.cancel();
    await expect(controller.checkpoint(scope)).rejects.toThrow();
    expect((await controller.markUnknown(scope, input, "send_uncertain")).state).toBe("unknown");
    expect((await controller.commitReceipt(scope, input, receipt(input))).state).toBe("committed");
    expect((await controller.read(scope, input))?.state).toBe("committed");
    expect(() => controller.read(scope, claim(owner, "invoke.2"))).toThrow("not_first_claim");
    expect(() => controller.claim(scope, claim(owner, "invoke.2"))).toThrow("first_command_only");
    await expect(controller.checkpoint(scope)).rejects.toThrow();
  }));
  it("rejects postawait cancelled opening and closes the actual opened store", async () => fixture(async (controller, _lane, owner, held) => {
    const original = Store.open, closed = vi.fn();
    vi.spyOn(Store, "open").mockImplementation(async (options) => {
      const store = await original(options), close = store.close.bind(store);
      vi.spyOn(store, "close").mockImplementation(async () => {
        closed();
        await close();
      });
      await held.cancel();
      return store;
    });
    await expect(controller.open(owner)).rejects.toThrow("invalid_stored_session");
    expect(closed).toHaveBeenCalledTimes(1);
  }));
  it("rejects changed original root fingerprint after an await without inventing node provenance", async () => fixture(async (_controller, lane, owner) => {
    let reads = 0;
    const controller = new Controller({
      pool: poolOf(lane),
      getRuntimeSession: async (projectId, runId) => {
        const stored = await lane.service.getRuntimeSession(projectId, runId);
        if (++reads > 1 && stored?.flow) return { ...stored, flow: { ...stored.flow, name: "Changed root" } };
        return stored;
      }
    });
    try { await expect(controller.open(owner)).rejects.toThrow("owner_changed"); } finally { await controller.close(); }
  }));
  it("close invalidates admission immediately and waits for actual delayed claim before lease release", async () => fixture(async (controller, _lane, owner) => {
    const scope = await controller.open(owner), input = claim(owner), original = Store.prototype.claimForRun;
    let release!: () => void, entered!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; }), started = new Promise<void>((resolve) => { entered = resolve; });
    vi.spyOn(Store.prototype, "claimForRun").mockImplementation(async function (this: Store, claimed, admission) {
      entered();
      await held;
      return original.call(this, claimed, admission);
    });
    const pending = controller.claim(scope, input);
    await started;
    let ended = false;
    const closing = controller.close().then(() => { ended = true; });
    expect(() => controller.claim(scope, input)).toThrow("closed");
    await Promise.resolve();
    expect(ended).toBe(false);
    release();
    // Claimed but never sent: settled as refused before sending (t911), so nothing is left uncertain and nothing is sent.
    await expect(pending).resolves.toMatchObject({ sendAllowed: false, record: { state: "refused_unsent", refusal: { code: "cancelled_before_send" } } });
    await closing;
    expect(ended).toBe(true);
  }));
  it("close waits pending open and closes rejected lease without registering a scope", async () => fixture(async (controller, _lane, owner) => {
    const original = Store.open;
    let release!: () => void, entered!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; }), started = new Promise<void>((resolve) => { entered = resolve; });
    const closed = vi.fn();
    vi.spyOn(Store, "open").mockImplementation(async (options) => {
      const store = await original(options), close = store.close.bind(store);
      vi.spyOn(store, "close").mockImplementation(async () => {
        closed();
        await close();
      });
      entered();
      await held;
      return store;
    });
    const opening = controller.open(owner);
    await started;
    let ended = false;
    const closing = controller.close().then(() => { ended = true; });
    await Promise.resolve();
    expect(ended).toBe(false);
    release();
    await expect(opening).rejects.toThrow("closed");
    await closing;
    expect(closed).toHaveBeenCalledTimes(1);
  }));
  it("aggregates cleanup error with rejected stale opening and exposes it again from controller drain", async () => fixture(async (controller, _lane, owner, held) => {
    const original = Store.open;
    const spy = vi.spyOn(Store, "open").mockImplementation(async (options) => {
      const store = await original(options), close = store.close.bind(store);
      vi.spyOn(store, "close").mockImplementation(async () => {
        await close();
        throw new Error("synthetic.cleanup_failed");
      });
      await held.cancel();
      return store;
    });
    await expect(controller.open(owner)).rejects.toMatchObject({ message: "command_run.rejected_open_cleanup_failed", errors: [expect.any(Error), expect.objectContaining({ message: "synthetic.cleanup_failed" })] });
    spy.mockRestore();
    await expect(controller.close()).rejects.toMatchObject({ message: "command_run.close_failed", errors: [expect.objectContaining({ message: "synthetic.cleanup_failed" })] });
  }, true));
});
