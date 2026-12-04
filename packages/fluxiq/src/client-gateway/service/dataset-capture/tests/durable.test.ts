// @fluxiq-test-group real-sql
import { describe, expect, it } from "vitest";
import { CLIENT_GATEWAY_DATASET_CAPTURE_CAPABILITY, CLIENT_GATEWAY_PROTOCOL_VERSION, type ClientGatewayActionResult, type ClientGatewayDatasetCaptureRequest, type ClientGatewayServerMessage } from "@fluxiq/contracts/client-gateway";
import { ClientGatewayService } from "../../../index.ts";
import { ClientGatewayCommandContext, clientGatewayCommandResultDigest } from "../../command-ledger/index.ts";
import { AutomationStudioProjectCommandLedgerStore } from "../../../../framework/persistence/automation/project/command-ledger/index.ts";
import { captureChunk, captureFixture, finishCapture } from "../../../../framework/persistence/automation/project/dataset-captures/tests/fixture.ts";

describe("durable command capture result authority", () => {
  it.each([false, true])("commits server receipts before delivery when a client claim is forged=%s", async (forged) => {
    const stored = await captureFixture();
    const owner = { projectId: "project.one", runId: "run.one", flowId: "flow.one", invocationId: "invocation.one", attemptId: "attempt.one", effectOrdinal: 0 };
    const context = ClientGatewayCommandContext.issue(owner);
    const ledger = await AutomationStudioProjectCommandLedgerStore.open({ pool: stored.pool, projectId: owner.projectId });
    let sentAction!: () => void;
    const dispatched = new Promise<void>((resolve) => { sentAction = resolve; });
    const sent: ClientGatewayServerMessage[] = [];
    const diagnostics: ClientGatewayActionResult[] = [];
    const gateway = new ClientGatewayService({
      commandTimeoutMs: 60_000,
      resolveCommandLedger: async () => ({ ledger, close: async () => undefined }),
      datasetCaptures: {
        owner: ({ context: issued }) => {
          if (!issued) return undefined;
          const value = ClientGatewayCommandContext.owner(issued);
          return { projectId: value.projectId, runId: value.runId, attemptId: value.attemptId };
        },
        open: async (scope) => {
          const writer = await stored.open({ sessionId: scope.sessionId, ...(scope.runId !== undefined ? { runId: scope.runId } : {}), ...(scope.attemptId !== undefined ? { attemptId: scope.attemptId } : {}) }, scope.projectId);
          return { writer, close: () => writer.close() };
        }
      }
    });
    const session = gateway.connect({ socket: { send: (raw) => {
      const message = JSON.parse(raw) as ClientGatewayServerMessage;
      sent.push(message);
      if (message.type === "server.execute_action") sentAction();
    } } });
    try {
      const lease = await stored.pool.acquire(owner.projectId);
      try {
        await lease.database.run("insert into flows (flow_id, name, scope_kind, visibility, origin, source_mode, status, created_at_ms, updated_at_ms) values (?, 'Synthetic', 'project', 'project', 'user', 'visual', 'draft', 1, 1)", [owner.flowId]);
        await lease.database.run("insert into runtime_runs (run_id, flow_id, flow_revision, status, trigger_kind, queued_at_ms, updated_at_ms) values (?, ?, 1, 'running', 'manual', 1, 1)", [owner.runId, owner.flowId]);
      } finally { await lease.release(); }
      await gateway.receive(session.sessionId, { id: "hello", type: "client.hello", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: 1, payload: { clientId: "client.one", clientType: "custom", capabilities: [{ id: CLIENT_GATEWAY_DATASET_CAPTURE_CAPABILITY, kind: "runtime" }] } });
      const pairing = gateway.snapshot().pairings.find((value) => value.requestedBySessionId === session.sessionId)!;
      await gateway.approvePairing(pairing.pairingCode, { approvedByUserId: "synthetic.user" });
      gateway.onEvent((event) => { if (event.type === "client.action_result") diagnostics.push(event.message.payload); });
      const action = gateway.executeAction(session.sessionId, { lasting: true, actionType: "synthetic.read", metadata: { datasetCaptureRequired: true } }, { context });
      await dispatched;
      if (action.message.type !== "server.execute_action") throw new Error("capture action missing");
      const grant = action.message.payload.datasetCapture!;
      const request = async (value: ClientGatewayDatasetCaptureRequest) => {
        await gateway.receive(session.sessionId, { id: value.requestId, type: "client.dataset_capture", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: 2, payload: value });
        const message = sent.at(-1)!;
        if (message.type !== "server.dataset_capture_ack") throw new Error("capture acknowledgement missing");
        return message.payload;
      };
      const began = await request({ requestId: "begin", commandId: action.commandId, operation: "begin", input: { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey: "synthetic.v1", mediaType: "application/json" } });
      if (!began.ok) throw new Error(began.code);
      if (!began.ok || began.operation !== "begin") throw new Error("capture begin refused");
      const captureId = began.result.captureId;
      const bytes = Buffer.from('{"value":"durable original"}');
      await request({ requestId: "part", commandId: action.commandId, operation: "append", input: captureChunk(captureId, 0, bytes) });
      const finished = await request({ requestId: "finish", commandId: action.commandId, operation: "finish", input: finishCapture(captureId, bytes) });
      if (!finished.ok || finished.operation !== "finish") throw new Error("capture finish refused");
      await gateway.receive(session.sessionId, { id: "result", type: "client.action_result", protocolVersion: CLIENT_GATEWAY_PROTOCOL_VERSION, timestamp: 3, payload: { commandId: action.commandId, status: "succeeded", ...(forged ? { payload: { datasetCaptures: [{ ...finished.result, captureId: "capture.foreign" }] } } : {}) } });
      const completion = await action.result;
      expect(completion.status).toBe("completed");
      if (completion.status !== "completed") throw new Error("durable completion missing");
      expect(completion.result).toMatchObject({ status: forged ? "failed" : "succeeded", payload: { datasetCaptures: [finished.result] } });
      expect(completion.receipt.resultDigest).toBe(clientGatewayCommandResultDigest(completion.result));
      expect((await ledger.readRun(owner.runId)).records[0]?.receipt).toEqual(completion.receipt);
      expect(diagnostics).toEqual([completion.result]);
      expect(await (await stored.open({ sessionId: session.sessionId, runId: owner.runId, attemptId: owner.attemptId })).getReceipt(captureId)).toMatchObject({ state: "complete", byteCount: bytes.length });
    } finally {
      await gateway.close();
      await ledger.close();
      await stored.close();
    }
  });
});
