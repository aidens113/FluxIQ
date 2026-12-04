// @fluxiq-test-group real-sql
import { describe, expect, it, vi } from "vitest";
import type { ClientGatewayClientMessage, ClientGatewayDatasetCaptureAck, ClientGatewayDatasetCaptureRequest, ClientGatewayServerMessage } from "@fluxiq/contracts/client-gateway";
import { CLIENT_GATEWAY_DATASET_CAPTURE_CAPABILITY, CLIENT_GATEWAY_PROTOCOL_VERSION } from "@fluxiq/contracts/client-gateway";
import { ClientGatewayService } from "../../../index.ts";
import { ClientGatewayTraceTap } from "../../trace-tap/index.ts";
import { ClientGatewayEventBus } from "../../event-bus.ts";
import { captureChunk, captureFixture, finishCapture } from "../../../../framework/persistence/automation/project/dataset-captures/tests/fixture.ts";

async function fixture(operation: (h: { gateway: ClientGatewayService; sessionId: string; sent: ClientGatewayServerMessage[]; request(value: ClientGatewayDatasetCaptureRequest): Promise<ClientGatewayDatasetCaptureAck>; setOwner(projectId: string): void; open: Awaited<ReturnType<typeof captureFixture>>["open"] }) => Promise<void>) {
  const stored = await captureFixture();
  let owner = { projectId: "project.one" };
  const gateway = new ClientGatewayService({ commandTimeoutMs: 60_000, datasetCaptures: { owner: () => owner, open: async (scope) => {
    const writer = await stored.open({ sessionId: scope.sessionId }, scope.projectId);
    return { writer, close: () => writer.close() };
  } } });
  const sent: ClientGatewayServerMessage[] = [];
  const session = gateway.connect({ socket: { send: (raw) => { sent.push(JSON.parse(raw) as ClientGatewayServerMessage); } } });
  let id = 0;
  const envelope = (type: ClientGatewayClientMessage["type"], payload: unknown) => ({ id: `message.${++id}`, type, protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: id, payload }) as ClientGatewayClientMessage;
  await gateway.receive(session.sessionId, envelope("client.hello", { clientId: "client.one", clientType: "sdk", capabilities: [{ id: CLIENT_GATEWAY_DATASET_CAPTURE_CAPABILITY }] }));
  const pairing = gateway.snapshot().pairings.find((item) => item.requestedBySessionId === session.sessionId)!;
  await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "user.synthetic" });
  const request = async (value: ClientGatewayDatasetCaptureRequest) => {
    await gateway.receiveRaw(session.sessionId, JSON.stringify(envelope("client.dataset_capture", value)));
    const ack = sent.at(-1)!;
    if (ack.type !== "server.dataset_capture_ack") throw new Error("missing capture acknowledgement");
    return ack.payload;
  };
  try { await operation({ gateway, sessionId: session.sessionId, sent, request, setOwner: (projectId) => { owner = { projectId }; }, open: stored.open }); }
  finally {
    await gateway.close();
    await stored.close();
    vi.restoreAllMocks();
  }
}

describe("authenticated capture gateway", () => {
  it("captures the trusted owner at issuance, bypasses raw trace/events and delivers server receipts", async () => fixture(async ({ gateway, sessionId, sent, request, setOwner, open }) => {
    const action = gateway.executeAction(sessionId, { lasting: true, actionType: "synthetic.read", metadata: { datasetCaptureRequired: true } });
    expect(action.message.type).toBe("server.execute_action");
    const grant = action.message.type === "server.execute_action" ? action.message.payload.datasetCapture! : undefined!;
    expect(grant.required).toBe(true);
    setOwner("project.other");
    const inbound = vi.spyOn(ClientGatewayTraceTap.prototype, "inboundText");
    const events = vi.spyOn(ClientGatewayEventBus.prototype, "emit");
    const started = await request({ requestId: "begin.one", commandId: action.commandId, operation: "begin", input: { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey: "synthetic.v1", mediaType: "application/json" } });
    if (!started.ok || started.operation !== "begin") throw new Error("begin refused");
    const captureId = started.result.captureId;
    const bytes = Buffer.from('"synthetic private source must stay in raw storage"');
    await request({ requestId: "part.one", commandId: action.commandId, operation: "append", input: captureChunk(captureId, 0, bytes) });
    const finished = await request({ requestId: "finish.one", commandId: action.commandId, operation: "finish", input: finishCapture(captureId, bytes) });
    expect(finished).toMatchObject({ ok: true, result: { state: "complete" } });
    expect(inbound).not.toHaveBeenCalled();
    expect(JSON.stringify(events.mock.calls)).not.toContain(bytes.toString("base64"));
    expect(JSON.stringify(sent)).not.toContain(bytes.toString("base64"));
    await gateway.receive(sessionId, { id: "result", type: "client.action_result", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: 10, payload: { commandId: action.commandId, status: "succeeded" } });
    const result = await action.result;
    expect(result).toMatchObject({ status: "succeeded", payload: { datasetCaptures: [{ captureId, state: "complete", byteCount: bytes.length }] } });
    expect(await (await open({ sessionId }, "project.one")).getReceipt(captureId)).toMatchObject({ state: "complete" });
    expect(await (await open({ sessionId }, "project.other")).getReceipt(captureId)).toBeNull();
    expect(await request({ requestId: "late", commandId: action.commandId, operation: "append", input: captureChunk(captureId, 1, bytes) })).toMatchObject({ ok: false });
  }));

  it("rejects forged receipt claims and publishes the same server truth to waiting caller and diagnostic", async () => fixture(async ({ gateway, sessionId, request }) => {
    const action = gateway.executeAction(sessionId, { lasting: true, actionType: "synthetic.read", metadata: { datasetCaptureRequired: true } });
    if (action.message.type !== "server.execute_action") throw new Error("wrong message");
    const grant = action.message.payload.datasetCapture!;
    const started = await request({ requestId: "begin", commandId: action.commandId, operation: "begin", input: { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey: "synthetic.v1", mediaType: "application/json" } });
    if (!started.ok || started.operation !== "begin") throw new Error("begin refused");
    const bytes = Buffer.from('"safe"');
    const captureId = started.result.captureId;
    await request({ requestId: "part", commandId: action.commandId, operation: "append", input: captureChunk(captureId, 0, bytes) });
    const finished = await request({ requestId: "finish", commandId: action.commandId, operation: "finish", input: finishCapture(captureId, bytes) });
    if (!finished.ok || finished.operation !== "finish") throw new Error("finish refused");
    const events = vi.spyOn(ClientGatewayEventBus.prototype, "emit");
    await gateway.receive(sessionId, { id: "forged", type: "client.action_result", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: 10, payload: { commandId: action.commandId, status: "succeeded", payload: { datasetCaptures: [{ ...finished.result, byteCount: 99_999 }] } } });
    const result = await action.result;
    expect(result).toMatchObject({ status: "failed", error: "capture.receipt_not_authorized", payload: { datasetCaptures: [{ byteCount: bytes.length }] } });
    const delivered = events.mock.calls.map(([event]) => event).find((event) => event.type === "client.action_result");
    expect(delivered).toMatchObject({ message: { payload: result } });
  }));

  it("malformed raw input traces no possible partial capture bytes", async () => fixture(async ({ gateway, sessionId }) => {
    const trace = vi.spyOn(ClientGatewayTraceTap.prototype, "parseFailed");
    await expect(gateway.receiveRaw(sessionId, '{"type":"client.dataset_capture","payload":{"bytesBase64":"synthetic-source')).rejects.toThrow("Invalid protocol message.");
    expect(JSON.stringify(trace.mock.calls)).not.toContain("synthetic-source");
  }));

  it.each(["missing", "canonical", "forged"] as const)("preserves complete originals and failed derived capture on a failed result with %s claims", async (claims) => fixture(async ({ gateway, sessionId, request, open }) => {
    const action = gateway.executeAction(sessionId, { lasting: true, actionType: "synthetic.read", metadata: { datasetCaptureRequired: true } });
    if (action.message.type !== "server.execute_action") throw new Error("wrong message");
    const grant = action.message.payload.datasetCapture!;
    const begin = async (schemaKey: string, requestId: string) => {
      const ack = await request({ requestId, commandId: action.commandId, operation: "begin", input: { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey, mediaType: "application/json" } });
      if (!ack.ok || ack.operation !== "begin") throw new Error("begin refused");
      return ack.result.captureId;
    };
    const originalId = await begin("synthetic.originals.v1", "begin.originals");
    const originalBytes = Buffer.from('{"value":"complete source"}');
    await request({ requestId: "part.originals", commandId: action.commandId, operation: "append", input: captureChunk(originalId, 0, originalBytes) });
    const original = await request({ requestId: "finish.originals", commandId: action.commandId, operation: "finish", input: finishCapture(originalId, originalBytes) });
    if (!original.ok || original.operation !== "finish") throw new Error("finish refused");
    const derivedId = await begin("synthetic.rows.v1", "begin.derived");
    await request({ requestId: "part.derived", commandId: action.commandId, operation: "append", input: captureChunk(derivedId, 0, Buffer.from('{"value":'), 0, 0, false) });
    const derived = await request({ requestId: "fail.derived", commandId: action.commandId, operation: "fail", input: { captureId: derivedId, issue: "source.changed" } });
    if (!derived.ok || derived.operation !== "fail") throw new Error("failure receipt missing");
    const receipts = [original.result, derived.result];
    const diagnostics: unknown[] = [];
    gateway.onEvent((event) => { if (event.type === "client.action_result") diagnostics.push(event.message.payload); });
    const payload = claims === "missing" ? {} : { datasetCaptures: claims === "forged" ? [{ ...original.result, byteCount: 0 }, derived.result] : receipts };
    await gateway.receive(sessionId, { id: "failed.result", type: "client.action_result", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: 10, payload: { commandId: action.commandId, status: "failed", error: "synthetic.read_failed", payload } });
    const result = await action.result;
    expect(result.status).toBe("failed");
    expect(result.error).toBe(claims === "forged" ? "capture.receipt_not_authorized" : "synthetic.read_failed");
    expect(result.payload?.datasetCaptures).toEqual(receipts);
    expect(receipts.map((receipt) => receipt.state)).toEqual(["complete", "failed"]);
    expect(diagnostics).toEqual([result]);
    const stored = await open({ sessionId });
    expect(await stored.getReceipt(originalId)).toEqual(original.result);
    expect(await stored.getReceipt(derivedId)).toEqual(derived.result);
  }));
});
