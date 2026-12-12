import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  CLIENT_GATEWAY_DATASET_CAPTURE_CAPABILITY,
  CLIENT_GATEWAY_PROTOCOL_VERSION,
  CLIENT_GATEWAY_RECONCILE_ANSWER_METADATA_KEY,
  type ClientGatewayClientMessage,
  type ClientGatewayDatasetCaptureAck,
  type ClientGatewayDatasetCaptureRequest,
  type ClientGatewayServerMessage
} from "@fluxiq/contracts/client-gateway";
import type { AutomationStudioDatasetCaptureReceipt, AutomationStudioDatasetCaptureWriter } from "@fluxiq/contracts/records";
import { ClientGatewayService } from "../../../index.ts";
import { COMMAND_ANSWER_MARGIN_MS } from "../../command-answer-margin.ts";
import type { ClientGatewayTimedWait, ClientGatewayTimerSource } from "../../types.ts";
import {
  ClientGatewayCommandContext as Context,
  ClientGatewayCommandLedgerController as Rules,
  ClientGatewayCommandOutcome as Outcome,
  type ClientGatewayCommandLedgerPort,
  type ClientGatewayCommandRecord
} from "../index.ts";
import { ClientGatewayCommandUnsentRefusal as Unsent } from "../unsent-refusal.ts";

const owner = { projectId: "project.1", runId: "run.1", flowId: "flow.1", invocationId: "invoke.1", attemptId: "attempt.1", effectOrdinal: 0 };
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const sha256 = (value: Buffer) => createHash("sha256").update(value).digest("hex");

function memoryLedger(): ClientGatewayCommandLedgerPort {
  let saved: ClientGatewayCommandRecord | null = null;
  return {
    claim: vi.fn(async (claim) => {
      const sendAllowed = saved === null;
      saved ??= { claim: structuredClone(claim), claimedAt: Date.now(), state: "pending", receipt: null, committedAt: null, unknownReason: null };
      Rules.validateRecord(claim, saved);
      return { sendAllowed, record: saved };
    }),
    commitReceipt: vi.fn(async (claim, receipt) => {
      if (!saved) throw new Error("missing");
      saved = { ...saved, claim, state: "committed", receipt, committedAt: Date.now(), unknownReason: null };
      Rules.validateRecord(claim, saved);
      return saved;
    }),
    markUnknown: vi.fn(async (_claim, reason) => {
      if (!saved) throw new Error("missing");
      if (saved.state !== "committed") saved = { ...saved, state: "unknown", unknownReason: reason };
      return saved;
    }),
    read: vi.fn(async () => saved),
    refuseUnsent: vi.fn(async (claim, proof) => {
      if (!saved || saved.state !== "pending") throw new Error("not pending");
      saved = { ...saved, state: "refused_unsent", refusal: { ...Unsent.read(proof, claim) } };
      return saved;
    })
  };
}

function memoryCapturePorts() {
  let seq = 0;
  let closed = 0;
  const open = async () => {
    const receipts = new Map<string, AutomationStudioDatasetCaptureReceipt>();
    const datasets = new Map<string, string>();
    const writer: AutomationStudioDatasetCaptureWriter = {
      begin: async (input) => {
        const captureId = `capture.${++seq}`;
        datasets.set(captureId, input.datasetId);
        return { version: 1, captureId, datasetId: input.datasetId, sourceKey: input.sourceKey, schemaKey: input.schemaKey, mediaType: input.mediaType };
      },
      append: async (chunk) => ({ nextSequence: chunk.sequence + 1 }),
      finish: async (input) => {
        const receipt: AutomationStudioDatasetCaptureReceipt = {
          version: 1,
          captureId: input.captureId,
          datasetId: datasets.get(input.captureId) ?? "dataset.unknown",
          state: input.state,
          recordCount: input.recordCount,
          byteCount: input.byteCount,
          chunkCount: input.chunkCount,
          digest: input.digest,
          exclusions: input.exclusions,
          issues: input.issues
        };
        receipts.set(input.captureId, receipt);
        return receipt;
      },
      fail: async (input) => {
        const receipt: AutomationStudioDatasetCaptureReceipt = {
          version: 1,
          captureId: input.captureId,
          datasetId: datasets.get(input.captureId) ?? "dataset.unknown",
          state: "failed",
          recordCount: 0,
          byteCount: 0,
          chunkCount: 0,
          digest: sha256(Buffer.alloc(0)),
          exclusions: { count: 0, reasons: [] },
          issues: [input.issue]
        };
        receipts.set(input.captureId, receipt);
        return receipt;
      }
    };
    return { writer, close: async () => { closed += 1; } };
  };
  return {
    ports: {
      owner: () => ({ projectId: owner.projectId, runId: owner.runId, attemptId: owner.attemptId }),
      open
    },
    closedCount: () => closed
  };
}

type TrackedTimer = { wait: ClientGatewayTimedWait; delayMs: number; fire: () => void; cancelled: boolean; fired: boolean };

function manualTimers() {
  const waits: TrackedTimer[] = [];
  const source: ClientGatewayTimerSource = (wait, delayMs, fire) => {
    const timer: TrackedTimer = { wait, delayMs, fire, cancelled: false, fired: false };
    waits.push(timer);
    return { cancel: () => { timer.cancelled = true; } };
  };
  const armed = () => waits.filter((timer) => !timer.cancelled && !timer.fired);
  const fireAllArmed = () => {
    const due = armed();
    for (const timer of due) {
      timer.fired = true;
      timer.fire();
    }
    return due.length;
  };
  return { source, waits, armed, fireAllArmed };
}

async function pairCaptureClient(gateway: ClientGatewayService, sent: ClientGatewayServerMessage[], clientId = "client.1", answersReconcile = false) {
  const session = gateway.connect({ socket: { send: (raw) => { sent.push(JSON.parse(raw) as ClientGatewayServerMessage); } } });
  const capabilities = [
    { id: CLIENT_GATEWAY_DATASET_CAPTURE_CAPABILITY, kind: "runtime" as const },
    ...(answersReconcile ? [{ id: "synthetic.actions", kind: "action" as const, actionTypes: ["synthetic.read"], metadata: { [CLIENT_GATEWAY_RECONCILE_ANSWER_METADATA_KEY]: true } }] : [])
  ];
  await gateway.receive(session.sessionId, { id: `hello.${clientId}`, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: 1, type: "client.hello", payload: { clientId, clientType: "custom", capabilities } });
  const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === session.sessionId)!;
  await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "synthetic.user" });
  sent.length = 0;
  return session.sessionId;
}

async function sendCapture(gateway: ClientGatewayService, sessionId: string, sent: ClientGatewayServerMessage[], payload: ClientGatewayDatasetCaptureRequest): Promise<ClientGatewayDatasetCaptureAck> {
  const msg: ClientGatewayClientMessage = { id: payload.requestId, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: 2, type: "client.dataset_capture", payload };
  await gateway.receive(sessionId, msg);
  const ack = sent.at(-1);
  if (!ack || ack.type !== "server.dataset_capture_ack") throw new Error("missing capture ack");
  return ack.payload;
}

function appendInput(captureId: string, sequence: number, bytes: Buffer, finalPart: boolean) {
  return { captureId, sequence, recordIndex: sequence, partIndex: 0, finalPart, bytesBase64: bytes.toString("base64"), digest: sha256(bytes) };
}

describe("dataset capture liveness refreshes command idle answer timer", () => {
  it("extends durable command idle wait on each authorized capture request so active streaming completes without timeout", async () => {
    const ledger = memoryLedger();
    const capture = memoryCapturePorts();
    const timers = manualTimers();
    const context = Context.issue(owner);
    const observer = { completed: vi.fn(async () => undefined), uncertain: vi.fn(async () => undefined) };
    Outcome.require(context, observer);
    const gateway = new ClientGatewayService({
      startTimer: timers.source,
      resolveCommandLedger: async () => ({ ledger, outcomeObserver: observer, close: async () => undefined }),
      datasetCaptures: capture.ports
    });
    const sent: ClientGatewayServerMessage[] = [];
    const sessionId = await pairCaptureClient(gateway, sent, "client.1", true);

    const response = gateway.executeAction(sessionId, { lasting: false, actionType: "synthetic.read", timeoutMs: 30_000, metadata: { datasetCaptureRequired: true } }, { context });
    await tick();
    expect(timers.waits).toHaveLength(1);
    expect(timers.waits[0]!.delayMs).toBe(30_000 + COMMAND_ANSWER_MARGIN_MS);
    expect(timers.armed()).toHaveLength(1);

    if (response.message.type !== "server.execute_action") throw new Error("expected execute_action");
    const grant = response.message.payload.datasetCapture!;
    const began = await sendCapture(gateway, sessionId, sent, { requestId: "req.begin", commandId: response.commandId, operation: "begin", input: { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey: "synthetic.v1", mediaType: "application/json" } });
    expect(began.ok).toBe(true);
    if (!began.ok || began.operation !== "begin") throw new Error("begin failed");
    expect(timers.waits).toHaveLength(2);
    expect(timers.waits[0]!.cancelled).toBe(true);
    expect(timers.waits[1]!.delayMs).toBe(30_000 + COMMAND_ANSWER_MARGIN_MS);
    expect(timers.armed()).toHaveLength(1);

    const part0 = Buffer.from('{"row":0}');
    const part1 = Buffer.from('{"row":1}');
    const ack0 = await sendCapture(gateway, sessionId, sent, { requestId: "req.part.0", commandId: response.commandId, operation: "append", input: appendInput(began.result.captureId, 0, part0, false) });
    expect(ack0.ok).toBe(true);
    expect(timers.waits).toHaveLength(3);
    expect(timers.waits[1]!.cancelled).toBe(true);
    expect(timers.armed()).toHaveLength(1);

    const ack1 = await sendCapture(gateway, sessionId, sent, { requestId: "req.part.1", commandId: response.commandId, operation: "append", input: appendInput(began.result.captureId, 1, part1, true) });
    expect(ack1.ok).toBe(true);
    expect(timers.waits).toHaveLength(4);
    expect(timers.waits[2]!.cancelled).toBe(true);
    expect(timers.armed()).toHaveLength(1);

    const all = Buffer.concat([part0, part1]);
    const finished = await sendCapture(gateway, sessionId, sent, {
      requestId: "req.finish",
      commandId: response.commandId,
      operation: "finish",
      input: { captureId: began.result.captureId, recordCount: 2, byteCount: all.length, chunkCount: 2, digest: sha256(all), state: "complete", exclusions: { count: 0, reasons: [] }, issues: [] }
    });
    expect(finished.ok).toBe(true);
    expect(timers.waits).toHaveLength(5);
    expect(timers.waits[3]!.cancelled).toBe(true);
    expect(timers.armed()).toHaveLength(1);
    expect(sent.some((message) => message.type === "server.reconcile_command")).toBe(false);

    await gateway.receive(sessionId, { id: "result.1", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: 3, type: "client.action_result", payload: { commandId: response.commandId, status: "succeeded" } });
    const completed = await response.result;
    expect(completed).toMatchObject({ status: "completed", result: { status: "succeeded" } });
    expect(timers.armed()).toHaveLength(0);
    expect(observer.completed).toHaveBeenCalledTimes(1);
    expect(observer.uncertain).not.toHaveBeenCalled();
    await gateway.close();
  });

  it("still times out and reconciles if a streaming capture stalls after extending liveness", async () => {
    const ledger = memoryLedger();
    const capture = memoryCapturePorts();
    const timers = manualTimers();
    const context = Context.issue(owner);
    const observer = { completed: vi.fn(async () => undefined), uncertain: vi.fn(async () => undefined) };
    Outcome.require(context, observer);
    const gateway = new ClientGatewayService({
      startTimer: timers.source,
      resolveCommandLedger: async () => ({ ledger, outcomeObserver: observer, close: async () => undefined }),
      datasetCaptures: capture.ports
    });
    const sent: ClientGatewayServerMessage[] = [];
    const sessionId = await pairCaptureClient(gateway, sent, "client.1", false);

    const response = gateway.executeAction(sessionId, { lasting: false, actionType: "synthetic.read", timeoutMs: 2_000, metadata: { datasetCaptureRequired: true } }, { context });
    await tick();
    if (response.message.type !== "server.execute_action") throw new Error("expected execute_action");
    const grant = response.message.payload.datasetCapture!;
    const began = await sendCapture(gateway, sessionId, sent, { requestId: "req.begin", commandId: response.commandId, operation: "begin", input: { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey: "synthetic.v1", mediaType: "application/json" } });
    expect(began.ok).toBe(true);
    expect(timers.waits).toHaveLength(2);
    expect(timers.waits[0]!.cancelled).toBe(true);

    // Chunks stop arriving: the refreshed idle timer fires and ends the command as uncertain.
    expect(timers.fireAllArmed()).toBe(1);
    expect(await response.result).toEqual({ status: "outcome_unknown" });
    expect(observer.uncertain).toHaveBeenCalledTimes(1);
    expect(capture.closedCount()).toBe(1);
    expect(timers.armed()).toHaveLength(0);
    await gateway.close();
  });

  it("does not extend liveness for refused or foreign-session capture requests", async () => {
    const ledger = memoryLedger();
    const capture = memoryCapturePorts();
    const timers = manualTimers();
    const context = Context.issue(owner);
    const gateway = new ClientGatewayService({
      startTimer: timers.source,
      resolveCommandLedger: async () => ({ ledger, close: async () => undefined }),
      datasetCaptures: capture.ports
    });
    const sent1: ClientGatewayServerMessage[] = [];
    const sent2: ClientGatewayServerMessage[] = [];
    const session1 = await pairCaptureClient(gateway, sent1, "client.1");
    const session2 = await pairCaptureClient(gateway, sent2, "client.2");

    const response = gateway.executeAction(session1, { lasting: false, actionType: "synthetic.read", timeoutMs: 2_000 }, { context });
    await tick();
    if (response.message.type !== "server.execute_action") throw new Error("expected execute_action");
    const grant = response.message.payload.datasetCapture!;

    const wrongSession = await sendCapture(gateway, session2, sent2, { requestId: "req.foreign", commandId: response.commandId, operation: "begin", input: { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey: "synthetic.v1", mediaType: "application/json" } });
    expect(wrongSession).toMatchObject({ ok: false, code: "capture.not_authorized" });
    const wrongDataset = await sendCapture(gateway, session1, sent1, { requestId: "req.wrong_dataset", commandId: response.commandId, operation: "begin", input: { datasetId: "dataset.forged", sourceKey: grant.sourceKey, schemaKey: "synthetic.v1", mediaType: "application/json" } });
    expect(wrongDataset).toMatchObject({ ok: false, code: "capture.not_authorized" });

    // Only the initial answer timer was ever armed; neither refused request refreshed it.
    expect(timers.waits).toHaveLength(1);
    expect(timers.waits[0]!.cancelled).toBe(false);
    await gateway.close();
  });

  it.each(["abort", "disconnect", "close"] as const)("cancels refreshed timer and cleans up on %s", async (cause) => {
    const ledger = memoryLedger();
    const capture = memoryCapturePorts();
    const timers = manualTimers();
    const context = Context.issue(owner);
    const abort = new AbortController();
    const gateway = new ClientGatewayService({
      startTimer: timers.source,
      resolveCommandLedger: async () => ({ ledger, close: async () => undefined }),
      datasetCaptures: capture.ports
    });
    const sent: ClientGatewayServerMessage[] = [];
    const sessionId = await pairCaptureClient(gateway, sent, "client.1", false);

    const response = gateway.executeAction(sessionId, { lasting: false, actionType: "synthetic.read", timeoutMs: 2_000 }, { context, signal: abort.signal });
    await tick();
    if (response.message.type !== "server.execute_action") throw new Error("expected execute_action");
    const grant = response.message.payload.datasetCapture!;
    const began = await sendCapture(gateway, sessionId, sent, { requestId: "req.begin", commandId: response.commandId, operation: "begin", input: { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey: "synthetic.v1", mediaType: "application/json" } });
    expect(began.ok).toBe(true);
    expect(timers.waits).toHaveLength(2);
    expect(timers.armed()).toHaveLength(1);

    if (cause === "abort") abort.abort();
    else if (cause === "disconnect") gateway.disconnect(sessionId, "transport_lost");
    else await gateway.close();

    expect(await response.result).toEqual({ status: "outcome_unknown" });
    expect(timers.armed()).toHaveLength(0);
    expect(capture.closedCount()).toBe(1);
    if (cause !== "close") await gateway.close();
  });

  it("extends non-durable command idle wait on active chunks and times out when stalled", async () => {
    const capture = memoryCapturePorts();
    const timers = manualTimers();
    const gateway = new ClientGatewayService({ startTimer: timers.source, datasetCaptures: capture.ports });
    const sent: ClientGatewayServerMessage[] = [];
    const sessionId = await pairCaptureClient(gateway, sent, "client.1", false);

    const response = gateway.executeAction(sessionId, { lasting: false, actionType: "synthetic.read", timeoutMs: 5_000 });
    expect(timers.waits).toHaveLength(1);
    expect(timers.waits[0]!.delayMs).toBe(5_000 + COMMAND_ANSWER_MARGIN_MS);

    if (response.message.type !== "server.execute_action") throw new Error("expected execute_action");
    const grant = response.message.payload.datasetCapture!;
    const began = await sendCapture(gateway, sessionId, sent, { requestId: "req.begin", commandId: response.commandId, operation: "begin", input: { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey: "synthetic.v1", mediaType: "application/json" } });
    expect(began.ok).toBe(true);
    expect(timers.waits).toHaveLength(2);
    expect(timers.waits[0]!.cancelled).toBe(true);
    expect(timers.armed()).toHaveLength(1);

    // Stalled upload still times out when the refreshed timer fires.
    expect(timers.fireAllArmed()).toBe(1);
    expect(await response.result).toMatchObject({ commandId: response.commandId, status: "timed_out" });
    expect(capture.closedCount()).toBe(1);
    expect(timers.armed()).toHaveLength(0);
    await gateway.close();
  });
});
