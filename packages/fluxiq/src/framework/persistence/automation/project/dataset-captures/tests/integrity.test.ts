// @fluxiq-test-group real-sql
import { afterEach, beforeEach, expect, it } from "vitest";
import { beginCapture, captureBytes, captureChunk, captureFixture, finishCapture } from "./fixture.ts";

let fixture: Awaited<ReturnType<typeof captureFixture>>;
beforeEach(async () => { fixture = await captureFixture(); });
afterEach(async () => { await fixture.close(); });

it("derives record counts from contiguous framing and refuses sequence, part and record gaps", async () => {
  const store = await fixture.open();
  const ref = await beginCapture(store);
  const bytes = Buffer.from('{"value":"whole"}');
  await expect(store.append(captureChunk(ref.captureId, 1, bytes))).rejects.toThrow("capture.sequence_gap");
  await expect(store.append(captureChunk(ref.captureId, 0, bytes, 1))).rejects.toThrow("capture.framing_gap");
  await store.append(captureChunk(ref.captureId, 0, bytes.subarray(0, 4), 0, 0, false));
  expect(await store.getReceipt(ref.captureId)).toMatchObject({ state: "incomplete", recordCount: 0, chunkCount: 1, issues: ["capture.writing"] });
  await expect(store.finish(finishCapture(ref.captureId, bytes))).rejects.toThrow("capture.record_unfinished");
  await expect(store.append(captureChunk(ref.captureId, 1, bytes.subarray(4), 0, 2))).rejects.toThrow("capture.framing_gap");
  await store.append(captureChunk(ref.captureId, 1, bytes.subarray(4), 0, 1));
  expect(await store.finish(finishCapture(ref.captureId, bytes, 1, 2))).toMatchObject({ recordCount: 1, chunkCount: 2 });
});

it("rejects forged totals, chunk/stream digests, noncanonical bytes and false completeness", async () => {
  const store = await fixture.open();
  const ref = await beginCapture(store);
  const bytes = Buffer.from("{}");
  const chunk = captureChunk(ref.captureId, 0, bytes);
  await expect(store.append({ ...chunk, digest: "0".repeat(64) })).rejects.toThrow("capture.chunk_digest_mismatch");
  await expect(store.append({ ...chunk, bytesBase64: `${chunk.bytesBase64}\n` })).rejects.toThrow("capture.invalid_encoding");
  await store.append(chunk);
  const expected = finishCapture(ref.captureId, bytes);
  for (const changed of [{ recordCount: 2 }, { byteCount: 3 }, { chunkCount: 2 }]) await expect(store.finish({ ...expected, ...changed })).rejects.toThrow("capture.count_mismatch");
  await expect(store.finish({ ...expected, digest: "0".repeat(64) })).rejects.toThrow("capture.stream_digest_mismatch");
  await expect(store.finish({ ...expected, state: "incomplete" })).rejects.toThrow("capture.invalid_completeness");
  await expect(store.finish({ ...expected, issues: ["source.missing"] })).rejects.toThrow("capture.invalid_completeness");
  await expect(store.finish({ ...expected, issues: ["this is source text"] })).rejects.toThrow("capture.invalid_issue");
  expect(await store.finish(expected)).toMatchObject({ recordCount: 1, state: "complete" });
});

it("does not publish after stored chunks are missing or corrupt", async () => {
  const store = await fixture.open();
  const lease = await fixture.pool.acquire("project.one");
  try {
    const ref = await beginCapture(store);
    const bytes = Buffer.from("{}");
    await store.append(captureChunk(ref.captureId, 0, bytes));
    await lease.database.run("delete from dataset_capture_chunks where capture_id = ?", [ref.captureId]);
    await expect(store.finish(finishCapture(ref.captureId, bytes))).rejects.toThrow("capture.counts_corrupt");
    await expect(captureBytes(store, ref.captureId)).rejects.toThrow("capture.chunk_missing");
    const damaged = await beginCapture(store);
    await store.append(captureChunk(damaged.captureId, 0, bytes));
    await lease.database.run("update dataset_capture_chunks set bytes_base64 = ? where capture_id = ?", [Buffer.from("changed").toString("base64"), damaged.captureId]);
    await expect(store.finish(finishCapture(damaged.captureId, bytes))).rejects.toThrow("capture.chunk_digest_mismatch");
    expect(await store.getReceipt(damaged.captureId)).toMatchObject({ state: "incomplete", issues: ["capture.writing"] });
  } finally { await lease.release(); }
});

it("rolls back a failed append, reports a stable storage failure and preserves earlier committed parts", async () => {
  const store = await fixture.open();
  const ref = await beginCapture(store);
  const first = Buffer.from('{"value":');
  await store.append(captureChunk(ref.captureId, 0, first, 0, 0, false));
  const lease = await fixture.pool.acquire("project.one");
  try { await lease.database.run("create trigger capture_fixture_reject before insert on dataset_capture_chunks when new.sequence = 1 begin select raise(abort, 'private fixture detail'); end"); }
  finally { await lease.release(); }
  await expect(store.append(captureChunk(ref.captureId, 1, Buffer.from('"end"}'), 0, 1))).rejects.toThrow(/^capture\.storage_failed$/u);
  expect(await store.getReceipt(ref.captureId)).toMatchObject({ state: "failed", recordCount: 0, byteCount: first.byteLength, chunkCount: 1, issues: ["capture.storage_failed"] });
  expect(await captureBytes(store, ref.captureId)).toEqual(first);
});

it("fails explicitly without discarding committed bytes and recovers only a confirmed abandoned owner", async () => {
  const store = await fixture.open();
  const ref = await beginCapture(store);
  const bytes = Buffer.from("{}");
  await store.append(captureChunk(ref.captureId, 0, bytes));
  const failed = await store.fail({ captureId: ref.captureId, issue: "source.interrupted" });
  expect(await store.fail({ captureId: ref.captureId, issue: "source.interrupted" })).toEqual(failed);
  expect(await captureBytes(store, ref.captureId)).toEqual(bytes);
  const pending = await beginCapture(store);
  await store.append(captureChunk(pending.captureId, 0, bytes));
  await store.close();
  const restored = await fixture.open();
  expect(await restored.getReceipt(pending.captureId)).toMatchObject({ state: "incomplete", issues: ["capture.writing"] });
  const other = await fixture.open({ sessionId: "session.other" });
  const active = await beginCapture(other);
  await expect(restored.recoverIncomplete({ confirmedAbandoned: false as true })).rejects.toThrow("capture.recovery_not_confirmed");
  expect(await restored.recoverIncomplete({ confirmedAbandoned: true })).toBe(1);
  expect(await restored.getReceipt(pending.captureId)).toMatchObject({ state: "incomplete", issues: ["capture.abandoned"], recordCount: 1 });
  expect(await other.getReceipt(active.captureId)).toMatchObject({ state: "incomplete", issues: ["capture.writing"] });
  await expect(restored.append(captureChunk(pending.captureId, 1, bytes))).rejects.toThrow("capture.immutable");
});
