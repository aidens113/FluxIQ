// @fluxiq-test-group real-sql
import { describe, expect, it } from "vitest";
import type { ClientGatewayDatasetCaptureAck, ClientGatewayDatasetCaptureRequest, ClientGatewaySession } from "@fluxiq/contracts/client-gateway";
import type { JsonValue } from "@fluxiq/contracts/core";
import type { AutomationStudioDatasetCaptureReceipt } from "@fluxiq/contracts/records";
import { CLIENT_GATEWAY_DATASET_CAPTURE_CAPABILITY } from "@fluxiq/contracts/client-gateway";
import { captureBytes, captureChunk, captureFixture, finishCapture } from "../../../../framework/persistence/automation/project/dataset-captures/tests/fixture.ts";
import { ClientGatewayDatasetCaptureHandler } from "../index.ts";

const session = (sessionId = "session.one", capable = true) => ({ sessionId, clientId: `client.${sessionId}`, capabilities: capable ? [{ id: CLIENT_GATEWAY_DATASET_CAPTURE_CAPABILITY }] : [] }) as ClientGatewaySession;
async function fixture(operation: (input: { handler: ClientGatewayDatasetCaptureHandler; grant: NonNullable<ReturnType<ClientGatewayDatasetCaptureHandler["issue"]>>; send(operation: ClientGatewayDatasetCaptureRequest["operation"], input: unknown, requestId?: string, sender?: string, commandId?: string): Promise<ClientGatewayDatasetCaptureAck>; open: Awaited<ReturnType<typeof captureFixture>>["open"]; alive: Set<string> }) => Promise<void>, options: { failAppend?: boolean; required?: boolean; onClose?(): void } = {}) {
  const stored = await captureFixture();
  const alive = new Set(["command.one", "command.two"]);
  const handler = new ClientGatewayDatasetCaptureHandler({ outstanding: (id, sender) => alive.has(id) && sender === "session.one", storage: {
    owner: () => ({ projectId: "project.one", required: options.required ?? true }),
    open: async (scope) => { const writer = await stored.open({ sessionId: scope.sessionId }, scope.projectId);
      return { writer: options.failAppend ? { begin: (value) => writer.begin(value), append: async () => { throw new Error("capture.storage_failed"); }, finish: (value) => writer.finish(value), fail: (value) => writer.fail(value) } : writer, close: async () => {
        await writer.close();
        options.onClose?.();
      } }; }
  } });
  const grant = handler.issue(session(), "command.one")!;
  let nextId = 0;
  const send = (operation: ClientGatewayDatasetCaptureRequest["operation"], input: unknown, requestId = `request.${++nextId}`, sender = "session.one", commandId = "command.one") => handler.handle(sender, `client.${sender}`, { requestId, commandId, operation, input });
  try { await operation({ handler, grant, send, open: stored.open, alive }); }
  finally {
    await handler.releaseGrants();
    await stored.close();
  }
}
function ref(ack: ClientGatewayDatasetCaptureAck): string {
  if (!ack.ok || ack.operation !== "begin") throw new Error("begin refused");
  return ack.result.captureId;
}

describe("command-bound capture transport", () => {
  it("acknowledges multiple parts, retries begin/append/finish idempotently and retains exact bytes", async () => fixture(async ({ grant, send, open }) => {
    const begin = { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey: "synthetic.v1", mediaType: "application/json" };
    const started = await send("begin", begin, "begin.retry");
    const captureId = ref(started);
    expect(await send("begin", begin, "begin.retry")).toEqual(started);
    expect(await send("begin", { ...begin, schemaKey: "conflicting.v1" }, "begin.retry")).toMatchObject({ ok: false, code: "capture.conflict" });
    const first = Buffer.from('"' + "first ".repeat(10_000));
    const second = Buffer.from("second".repeat(2_000) + '"');
    const one = captureChunk(captureId, 0, first, 0, 0, false);
    const two = captureChunk(captureId, 1, second, 0, 1, true);
    expect(await send("append", one)).toMatchObject({ ok: true, result: { nextSequence: 1 } });
    expect(await send("append", one, "begin.retry")).toMatchObject({ ok: false, code: "capture.conflict" });
    expect(await send("append", one)).toMatchObject({ ok: true, result: { nextSequence: 1 } });
    expect(await send("append", two)).toMatchObject({ ok: true, result: { nextSequence: 2 } });
    const all = Buffer.concat([first, second]);
    const finish = finishCapture(captureId, all, 1, 2);
    const receipt = await send("finish", finish);
    expect(receipt).toMatchObject({ ok: true, result: { state: "complete", byteCount: all.length, recordCount: 1, chunkCount: 2 } });
    expect(await send("finish", finish)).toMatchObject({ ok: true, result: receipt.ok ? receipt.result : null });
    expect(await captureBytes(await open(), captureId)).toEqual(all);
  }));

  it("names what a command streams by a name of its own, the same each time and never the command's id", async () => fixture(async ({ grant, handler }) => {
    await handler.releaseGrants("command.one");
    expect(handler.issue(session(), "command.one")).toEqual(grant);
    expect(handler.issue(session(), "command.two")!.datasetId).not.toBe(grant.datasetId);
    expect([grant.datasetId, grant.sourceKey]).not.toContain("command.one");
  }));

  it("rejects forged owners, foreign sessions/commands/captures and no longer outstanding commands", async () => fixture(async ({ grant, send, handler, alive, open }) => {
    const begin = { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey: "synthetic.v1", mediaType: "application/json" };
    expect(await send("begin", { ...begin, projectId: "project.other" })).toMatchObject({ ok: false, code: "capture.invalid_request" });
    expect(await send("begin", { ...begin, datasetId: "another.dataset" })).toMatchObject({ ok: false, code: "capture.not_authorized" });
    expect(await send("begin", begin, undefined, "session.other")).toMatchObject({ ok: false, code: "capture.not_authorized" });
    expect(await handler.handle("session.one", "client.foreign", { requestId: "forged.client", commandId: "command.one", operation: "begin", input: begin })).toMatchObject({ ok: false, code: "capture.not_authorized" });
    const captureId = ref(await send("begin", begin));
    handler.issue(session(), "command.two");
    expect(await send("append", captureChunk(captureId, 0, Buffer.from("safe")), undefined, undefined, "command.two")).toMatchObject({ ok: false, code: "capture.not_authorized" });
    expect(await (await open({ sessionId: "session.one" }, "project.other")).getReceipt(captureId)).toBeNull();
    alive.delete("command.one");
    expect(await send("append", captureChunk(captureId, 0, Buffer.from("safe")))).toMatchObject({ ok: false, code: "capture.not_authorized" });
  }));

  it("rejects malformed base64, oversized transient parts, wrong digests, gaps and conflicting retries", async () => fixture(async ({ grant, send }) => {
    const captureId = ref(await send("begin", { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey: "synthetic.v1", mediaType: "application/json" }));
    const chunk = captureChunk(captureId, 0, Buffer.from("first"));
    expect(await send("append", { ...chunk, bytesBase64: "bad!" })).toMatchObject({ ok: false, code: "capture.invalid_request" });
    expect(await send("append", captureChunk(captureId, 0, Buffer.alloc(65_537)))).toMatchObject({ ok: false, code: "capture.invalid_request" });
    expect(await send("append", { ...chunk, digest: "0".repeat(64) })).toMatchObject({ ok: false });
    expect(await send("append", { ...chunk, sequence: 1 })).toMatchObject({ ok: false });
    expect(await send("append", chunk)).toMatchObject({ ok: true });
    expect(await send("append", captureChunk(captureId, 0, Buffer.from("changed")))).toMatchObject({ ok: false, code: "capture.conflict" });
    expect(await send("finish", finishCapture(captureId, Buffer.from("forged")))).toMatchObject({ ok: false });
  }));

  it("disconnect preserves committed parts and prevents a complete receipt", async () => fixture(async ({ grant, send, handler, open }) => {
    const captureId = ref(await send("begin", { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey: "synthetic.v1", mediaType: "application/json" }));
    await send("append", captureChunk(captureId, 0, Buffer.from("retained")));
    await handler.releaseSessionGrants("session.one");
    expect(await send("finish", finishCapture(captureId, Buffer.from("retained")))).toMatchObject({ ok: false });
    const stored = await open();
    expect(await stored.getReceipt(captureId)).toMatchObject({ state: "failed", byteCount: 8, issues: ["capture.interrupted"] });
    expect(await captureBytes(stored, captureId)).toEqual(Buffer.from("retained"));
  }));

  it("storage failure refuses the write and a required action cannot succeed without finalization", async () => fixture(async ({ grant, send, handler }) => {
    const captureId = ref(await send("begin", { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey: "synthetic.v1", mediaType: "application/json" }));
    expect(await send("append", captureChunk(captureId, 0, Buffer.from("safe")))).toMatchObject({ ok: false, code: "capture.storage_failed" });
    expect(await handler.settled("command.one", { commandId: "command.one", status: "succeeded" })).toMatchObject({ status: "failed", error: "capture.required_not_finished" });
  }, { failAppend: true }));

  it("takes a recorded answer's captures only as the host holds them, and none it does not", async () => {
    const receipt: AutomationStudioDatasetCaptureReceipt = { version: 1, captureId: "capture.recorded", datasetId: "data", state: "complete", recordCount: 1, byteCount: 2, chunkCount: 1, digest: "0", exclusions: { count: 0, reasons: [] }, issues: [] };
    const answer = (datasetCaptures: unknown) => ({ commandId: "command.replayed", status: "succeeded" as const, payload: { datasetCaptures: datasetCaptures as JsonValue } });
    const handlerOf = (recorded?: (captureId: string) => Promise<AutomationStudioDatasetCaptureReceipt | null>) => new ClientGatewayDatasetCaptureHandler({ outstanding: () => true, storage: { owner: () => undefined, open: async () => { throw new Error("capture.storage_failed"); }, ...(recorded ? { recorded } : {}) } });
    const held = async (captureId: string) => (captureId === receipt.captureId ? receipt : null);
    expect(await handlerOf(held).settled("command.replayed", answer([receipt]))).toEqual(answer([receipt]));
    const refused = "capture.receipt_not_authorized";
    const gone = async () => { throw new Error("gone"); };
    for (const [handler, claimed, error] of [
      [handlerOf(held), [{ ...receipt, recordCount: 9 }], refused], [handlerOf(held), [receipt, { ...receipt, captureId: "capture.other" }], refused], [handlerOf(held), "capture.recorded", refused], [handlerOf(held), [null], refused],
      [handlerOf(async () => null), [receipt], refused], [handlerOf(), [receipt], refused], [handlerOf(gone), [receipt], "capture.storage_failed"]
    ] as const) {
      const settled = await handler.settled("command.replayed", answer(claimed));
      expect(settled).toMatchObject({ status: "failed", error });
      expect(JSON.stringify(settled.payload ?? {})).not.toContain('"recordCount":9');
    }
  });

  it("supports multiple captures and verifies receipts independently of object and array insertion order", async () => fixture(async ({ grant, send, handler }) => {
    const receipts = [];
    for (const schemaKey of ["synthetic.originals.v1", "synthetic.rows.v1"]) {
      const captureId = ref(await send("begin", { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey, mediaType: "application/json" }));
      const bytes = Buffer.from(JSON.stringify(schemaKey));
      await send("append", captureChunk(captureId, 0, bytes));
      const finished = await send("finish", finishCapture(captureId, bytes));
      if (!finished.ok || finished.operation !== "finish") throw new Error("finish refused");
      receipts.push(finished.result);
    }
    const reordered = [...receipts].reverse().map((receipt) => Object.fromEntries(Object.entries({ ...receipt, exclusions: { reasons: receipt.exclusions.reasons, count: receipt.exclusions.count } }).reverse()));
    expect(await handler.settled("command.one", { commandId: "command.one", status: "succeeded", payload: { datasetCaptures: reordered } })).toEqual({ commandId: "command.one", status: "succeeded", payload: { datasetCaptures: receipts } });
  }));

  it("duplicate issuance or a reconnect cannot replace an opened command authority or orphan its lease", async () => {
    let closed = 0;
    await fixture(async ({ grant, send, handler, open }) => {
      const captureId = ref(await send("begin", { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey: "synthetic.v1", mediaType: "application/json" }));
      const bytes = Buffer.from('"retained original authority"');
      await send("append", captureChunk(captureId, 0, bytes));
      expect(() => handler.issue(session(), "command.one")).toThrow("capture.conflict");
      expect(() => handler.issue(session("session.reconnected"), "command.one")).toThrow("capture.conflict");
      expect(await send("finish", finishCapture(captureId, bytes))).toMatchObject({ ok: true, result: { captureId, state: "complete" } });
      await handler.releaseGrants("command.one");
      expect(closed).toBe(1);
      expect(await captureBytes(await open(), captureId)).toEqual(bytes);
    }, { onClose: () => { closed += 1; } });
    expect(closed).toBe(1);
  });

  it("rejects repeated receipt IDs and refuses an unfinished capture claimed as complete", async () => fixture(async ({ grant, send, handler }) => {
    const begin = { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey: "synthetic.v1", mediaType: "application/json" };
    const firstId = ref(await send("begin", begin));
    const bytes = Buffer.from('"safe"');
    await send("append", captureChunk(firstId, 0, bytes));
    const finished = await send("finish", finishCapture(firstId, bytes));
    if (!finished.ok || finished.operation !== "finish") throw new Error("finish refused");
    const writingId = ref(await send("begin", begin));
    const duplicate = await handler.settled("command.one", { commandId: "command.one", status: "succeeded", payload: { datasetCaptures: [finished.result, finished.result] } });
    expect(duplicate).toMatchObject({ status: "failed", error: "capture.receipt_not_authorized", payload: { datasetCaptures: [{ captureId: firstId, state: "complete" }, { captureId: writingId, state: "failed" }] } });
  }));

  it("a claimed complete receipt for a writing capture never becomes server truth", async () => fixture(async ({ grant, send, handler }) => {
    const captureId = ref(await send("begin", { datasetId: grant.datasetId, sourceKey: grant.sourceKey, schemaKey: "synthetic.v1", mediaType: "application/json" }));
    const claim = { version: 1, captureId, datasetId: grant.datasetId, state: "complete", recordCount: 0, byteCount: 0, chunkCount: 0, digest: "0".repeat(64), exclusions: { count: 0, reasons: [] }, issues: [] };
    const result = await handler.settled("command.one", { commandId: "command.one", status: "succeeded", payload: { datasetCaptures: [claim] } });
    expect(result).toMatchObject({ status: "failed", error: "capture.receipt_not_authorized", payload: { datasetCaptures: [{ captureId, state: "failed", issues: ["capture.interrupted"] }] } });
  }));

  it("an act its client said was done is never said to have done nothing when its rows cannot be verified", async () => fixture(async ({ handler }) => {
    const unacted = { category: "action_failed", code: "synthetic.refused", retryable: true, effect: "unacted" } as const;
    const payload = { datasetCaptures: [{ version: 1, captureId: "capture.other", datasetId: "other", state: "complete", recordCount: 0, byteCount: 0, chunkCount: 0, digest: "0".repeat(64), exclusions: { count: 0, reasons: [] }, issues: [] }] };
    const made = await handler.settled("command.one", { commandId: "command.one", status: "succeeded", failure: unacted, payload });
    expect(made).toMatchObject({ status: "failed", error: "capture.receipt_not_authorized" });
    expect(made).not.toHaveProperty("failure");
    const refused = await handler.settled("command.one", { commandId: "command.one", status: "failed", failure: unacted, payload });
    expect(refused).toMatchObject({ status: "failed", failure: unacted });
  }));

  it("required grants refuse absent capability, storage and ownership; ordinary commands remain compatible", () => {
    const open = async () => { throw new Error("unused"); };
    const handler = new ClientGatewayDatasetCaptureHandler({ outstanding: () => true, storage: { owner: () => ({ projectId: "project.one" }), open } });
    expect(() => handler.issue(session(undefined, false), "required", undefined, true)).toThrow("capture.unsupported");
    expect(handler.issue(session(undefined, false), "ordinary")).toBeUndefined();
    const absent = new ClientGatewayDatasetCaptureHandler({ outstanding: () => true });
    expect(() => absent.issue(session(), "required", undefined, true)).toThrow("capture.not_authorized");
    const unavailable = new ClientGatewayDatasetCaptureHandler({ outstanding: () => true, storage: { owner: () => ({ projectId: "project.one" }), available: () => false, open } });
    expect(() => unavailable.issue(session(), "required", undefined, true)).toThrow("capture.storage_failed");
  });
});
