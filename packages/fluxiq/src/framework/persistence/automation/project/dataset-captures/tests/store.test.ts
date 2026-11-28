// @fluxiq-test-group real-sql
import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { AutomationStudioProjectDatasetCaptureStore } from "../index.ts";
import { beginCapture, captureBytes, captureChunk, captureFixture, finishCapture } from "./fixture.ts";

let fixture: Awaited<ReturnType<typeof captureFixture>>;
beforeEach(async () => { fixture = await captureFixture(); });
afterEach(async () => { await fixture.close(); });

it("retains more than 100,000 cumulative records with no dedupe or total cap", async () => {
  const store = await fixture.open();
  const bytes = Buffer.from('{"value":"identical"}');
  let total = 0;
  for (const count of [60_001, 40_001]) {
    const ref = await beginCapture(store);
    const hash = createHash("sha256");
    function* records() {
      for (let index = 0; index < count; index += 1) {
        hash.update(bytes);
        yield captureChunk(ref.captureId, index, bytes);
      }
    }
    expect(await store.appendAll({ captureId: ref.captureId, chunks: records() })).toEqual({ nextSequence: count });
    const expectedDigest = hash.digest("hex");
    const receipt = await store.finish({ ...finishCapture(ref.captureId, bytes, count, count), byteCount: count * bytes.byteLength, digest: expectedDigest });
    expect(receipt).toMatchObject({ ...ref, state: "complete", recordCount: count, chunkCount: count, byteCount: count * bytes.byteLength, digest: expectedDigest });
    let read = 0;
    const actual = createHash("sha256");
    for await (const chunk of store.chunks(ref)) {
      expect(chunk.sequence).toBe(read);
      expect(chunk.recordIndex).toBe(read);
      actual.update(Buffer.from(chunk.bytesBase64, "base64"));
      read += 1;
    }
    expect(read).toBe(count);
    expect(actual.digest("hex")).toBe(expectedDigest);
    total += receipt.recordCount;
  }
  expect(total).toBe(100_002);
});

it("streams deep JSON and a large record through arbitrary Unicode byte boundaries exactly", async () => {
  const store = await fixture.open();
  const ref = await beginCapture(store);
  let source: unknown = { value: "世🙂é".repeat(20_000) };
  for (let depth = 0; depth < 96; depth += 1) source = { child: source };
  const bytes = Buffer.from(JSON.stringify(source));
  expect(bytes.byteLength).toBeGreaterThan(64 * 1024);
  let parts = 0;
  async function* chunks() {
    for (let offset = 0; offset < bytes.byteLength; offset += 4_093) {
      const end = Math.min(bytes.byteLength, offset + 4_093);
      yield captureChunk(ref.captureId, parts, bytes.subarray(offset, end), 0, parts++, end === bytes.byteLength);
    }
  }
  await store.appendAll({ captureId: ref.captureId, chunks: chunks() });
  const receipt = await store.finish(finishCapture(ref.captureId, bytes, 1, parts));
  expect(receipt.recordCount).toBe(1);
  expect(await captureBytes(store, ref.captureId)).toEqual(bytes);
  expect(JSON.parse((await captureBytes(store, ref.captureId)).toString("utf8"))).toEqual(source);
  const resumed: number[] = [];
  for await (const chunk of store.chunks({ captureId: ref.captureId, afterSequence: parts - 3 })) resumed.push(chunk.sequence);
  expect(resumed).toEqual([parts - 2, parts - 1]);
});

it("accepts only identical retries and publishes immutable, independently copied receipts", async () => {
  const store = await fixture.open();
  const ref = await beginCapture(store);
  const bytes = Buffer.from('{"value":"before"}');
  const chunk = captureChunk(ref.captureId, 0, bytes);
  expect(await store.append(chunk)).toEqual({ nextSequence: 1 });
  expect(await store.append(chunk)).toEqual({ nextSequence: 1 });
  await expect(store.append({ ...chunk, partIndex: 1 })).rejects.toThrow("capture.chunk_conflict");
  await expect(store.append(captureChunk(ref.captureId, 0, Buffer.from("other")))).rejects.toThrow("capture.chunk_conflict");
  const expected = finishCapture(ref.captureId, bytes);
  const receipt = await store.finish(expected);
  expect(await store.finish(expected)).toEqual(receipt);
  expect(await store.append(chunk)).toEqual({ nextSequence: 1 });
  await expect(store.append(captureChunk(ref.captureId, 1, bytes))).rejects.toThrow("capture.immutable");
  await expect(store.fail({ captureId: ref.captureId, issue: "source.failed" })).rejects.toThrow("capture.immutable");
  await expect(store.finish({ ...expected, state: "incomplete", issues: ["source.unavailable"] })).rejects.toThrow("capture.immutable");
  receipt.issues.push("source.fake");
  expect((await store.getReceipt(ref.captureId))?.issues).toEqual([]);
});

it("stores an empty capture honestly and separates source gaps from retained byte integrity", async () => {
  const store = await fixture.open();
  const empty = await beginCapture(store);
  expect(await store.finish(finishCapture(empty.captureId, Buffer.alloc(0), 0, 0))).toMatchObject({ state: "complete", recordCount: 0, chunkCount: 0, byteCount: 0 });
  const ref = await beginCapture(store);
  const bytes = Buffer.from('{"value":"available"}');
  await store.append(captureChunk(ref.captureId, 0, bytes));
  const receipt = await store.finish({ ...finishCapture(ref.captureId, bytes), state: "incomplete", exclusions: { count: 1, reasons: ["source.policy_excluded"] }, issues: ["source.unavailable"] });
  expect(receipt).toMatchObject({ state: "incomplete", recordCount: 1, issues: ["source.unavailable"], exclusions: { count: 1, reasons: ["source.policy_excluded"] }, digest: finishCapture(ref.captureId, bytes).digest });
  expect(await captureBytes(store, ref.captureId)).toEqual(bytes);
});

it("refuses unavailable storage and keeps project and trusted owner scopes isolated", async () => {
  await expect(AutomationStudioProjectDatasetCaptureStore.open({ pool: undefined, projectId: "project.one", scope: { sessionId: "session.one" } })).rejects.toThrow("capture.storage_unavailable");
  const store = await fixture.open();
  const ref = await beginCapture(store);
  const otherOwner = await fixture.open({ sessionId: "session.other" });
  const otherProject = await fixture.open({ sessionId: "session.one" }, "project.other");
  expect(await otherOwner.getReceipt(ref.captureId)).toBeNull();
  expect(await otherProject.getReceipt(ref.captureId)).toBeNull();
  await expect(otherOwner.append(captureChunk(ref.captureId, 0, Buffer.from("{}")))).rejects.toThrow("capture.not_found");
  await expect(store.begin({ datasetId: "../unsafe", sourceKey: "source.one", schemaKey: "source.v1", mediaType: "application/json" })).rejects.toThrow("capture.invalid_identifier");
});
