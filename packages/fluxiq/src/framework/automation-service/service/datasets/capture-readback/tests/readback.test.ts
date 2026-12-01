// @fluxiq-test-group real-sql
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAutomationStudioDatasetCaptureDigest } from "@fluxiq/contracts/dataset-capture-digest";
import { automationStudioDatasetCaptureReceiptsEqual, type AutomationStudioDatasetCaptureReadbackPage } from "@fluxiq/contracts/records";
import { AutomationStudioDatasetCaptureReadback } from "../index.ts";
import { AUTOMATION_STUDIO_PROJECT_DATABASE_IDLE_CLOSE_MS, type AutomationStudioProjectStore } from "../../../projects/index.ts";
import { beginCapture, captureChunk, captureFixture, finishCapture } from "../../../../../persistence/automation/project/dataset-captures/tests/fixture.ts";
import { AutomationStudioProjectDatabasePool } from "../../../../../persistence/automation/project/index.ts";

let fixture: Awaited<ReturnType<typeof captureFixture>>;
const projects = { findProjectSummary: async () => ({}) } as unknown as AutomationStudioProjectStore;
// The service's own pool grace (`run-datasets.ts` reads through the service's pool), so pages read
// back to back reuse one connection as they do in the service, instead of reopening it per page.
beforeEach(async () => { fixture = await captureFixture({ idleCloseMs: AUTOMATION_STUDIO_PROJECT_DATABASE_IDLE_CLOSE_MS }); });
afterEach(async () => { await fixture.close(); });

async function pages(reader: AutomationStudioDatasetCaptureReadback, captureId: string): Promise<AutomationStudioDatasetCaptureReadbackPage[]> {
  const result: AutomationStudioDatasetCaptureReadbackPage[] = [];
  let cursor: string | null = null;
  const seen = new Set<string>();
  do {
    const page = await reader.page({ projectId: "project.one", captureId, cursor });
    expect(Buffer.byteLength(JSON.stringify({ ok: true, payload: page }), "utf8")).toBeLessThanOrEqual(64 * 1024);
    if (result[0]) expect(automationStudioDatasetCaptureReceiptsEqual(result[0].capture.receipt, page.capture.receipt)).toBe(true);
    result.push(page);
    cursor = page.page.nextCursor;
    if (cursor !== null) {
      expect(seen.has(cursor)).toBe(false);
      seen.add(cursor);
    }
  } while (cursor !== null);
  return result;
}

function verifiedRecords(results: AutomationStudioDatasetCaptureReadbackPage[]): Buffer[] {
  const stream = createAutomationStudioDatasetCaptureDigest();
  let chunkHash = createAutomationStudioDatasetCaptureDigest();
  const records: Buffer[] = [];
  let record: Buffer[] = [];
  let sequence = 0;
  let offset = 0;
  let totalBytes = 0;
  let recordIndex = 0;
  let partIndex = 0;
  for (const page of results) for (const fragment of page.fragments) {
    expect([fragment.sequence, fragment.byteOffset, fragment.recordIndex, fragment.partIndex]).toEqual([sequence, offset, recordIndex, partIndex]);
    const bytes = Buffer.from(fragment.bytesBase64, "base64");
    record.push(bytes);
    chunkHash.update(bytes);
    stream.update(bytes);
    offset += bytes.length;
    totalBytes += bytes.length;
    if (offset === fragment.chunkByteCount) {
      expect(chunkHash.digestHex()).toBe(fragment.digest);
      chunkHash = createAutomationStudioDatasetCaptureDigest();
      sequence += 1;
      offset = 0;
      if (fragment.finalPart) {
        records.push(Buffer.concat(record));
        record = [];
        recordIndex += 1;
        partIndex = 0;
      } else partIndex += 1;
    }
  }
  const receipt = results[0]!.capture.receipt;
  expect([totalBytes, sequence, recordIndex]).toEqual([receipt.byteCount, receipt.chunkCount, receipt.recordCount]);
  if (receipt.digest !== undefined) expect(stream.digestHex()).toBe(receipt.digest);
  expect(results.at(-1)!.page).toEqual({ nextCursor: null, exhausted: true });
  return records;
}

describe("durable capture review pages", () => {
  it("preserves zero-byte non-final/final parts and truthfully exhausts a zero-row capture", async () => {
    const store = await fixture.open();
    const ref = await beginCapture(store);
    const bytes = Buffer.from('{"value":"synthetic"}');
    await store.append(captureChunk(ref.captureId, 0, Buffer.alloc(0), 0, 0, false));
    await store.append(captureChunk(ref.captureId, 1, bytes, 0, 1, false));
    await store.append(captureChunk(ref.captureId, 2, Buffer.alloc(0), 0, 2, true));
    await store.finish(finishCapture(ref.captureId, bytes, 1, 3));
    const reader = new AutomationStudioDatasetCaptureReadback(projects, fixture.pool);
    const result = await pages(reader, ref.captureId);
    expect(result.flatMap(page => page.fragments).map(fragment => [fragment.sequence, fragment.partIndex, fragment.chunkByteCount, fragment.finalPart])).toEqual([[0, 0, 0, false], [1, 1, bytes.length, false], [2, 2, 0, true]]);
    expect(verifiedRecords(result)).toEqual([bytes]);
    const empty = await beginCapture(store);
    const receipt = await store.finish(finishCapture(empty.captureId, Buffer.alloc(0), 0, 0));
    const page = await reader.page({ projectId: "project.one", captureId: empty.captureId });
    expect(page.capture.receipt).toEqual(receipt);
    expect(page.fragments).toEqual([]);
    expect(page.page).toEqual({ nextCursor: null, exhausted: true });
    expect(verifiedRecords([page])).toEqual([]);
  });

  it("reaches all10002 source records including late,80KiB and deeply nested values without recapture", async () => {
    const store = await fixture.open();
    const ref = await beginCapture(store);
    const hash = createHash("sha256");
    let byteCount = 0;
    const large = "synthetic complete value ".repeat(4000);
    const deep = `{"deep":${'{"next":'.repeat(3000)}0${"}".repeat(3000)}}`;
    function* chunks() {
      for (let index = 0; index < 10002; index += 1) {
        const bytes = Buffer.from(index === 0 ? JSON.stringify({ index, value: large }) : index === 1 ? deep : JSON.stringify({ index, value: index === 10001 ? "synthetic late only match" : "synthetic ordinary" }));
        hash.update(bytes);
        byteCount += bytes.length;
        yield captureChunk(ref.captureId, index, bytes);
      }
    }
    await store.appendAll({ captureId: ref.captureId, chunks: chunks() });
    const receipt = await store.finish({ captureId: ref.captureId, recordCount: 10002, chunkCount: 10002, byteCount, digest: hash.digest("hex"), state: "complete", exclusions: { count: 0, reasons: [] }, issues: [] });
    await store.close();
    const result = await pages(new AutomationStudioDatasetCaptureReadback(projects, fixture.pool, { responseBytes: 64 * 1024 }), ref.captureId);
    expect(result.length).toBeGreaterThan(1);
    expect(result[0]!.capture.receipt).toEqual(receipt);
    const records = verifiedRecords(result);
    expect(JSON.parse(records[0]!.toString("utf8"))).toEqual({ index: 0, value: large });
    expect(records[1]!.toString("utf8")).toBe(deep);
    expect(JSON.parse(records.at(-1)!.toString("utf8"))).toEqual({ index: 10001, value: "synthetic late only match" });
    expect(records).toHaveLength(10002);
  });

  it("reads every page on a fresh connection while another connection holds the write lock, and writes nothing", async () => {
    const store = await fixture.open();
    const ref = await beginCapture(store);
    const bytes = Buffer.from(JSON.stringify({ value: "x".repeat(20000) }));
    await store.append(captureChunk(ref.captureId, 0, bytes));
    await store.finish(finishCapture(ref.captureId, bytes));
    const writer = await fixture.pool.acquire("project.one");
    const before = await writer.database.get("select status, updated_at_ms as updatedAt from automation_schema_state");
    // A second pool is a second connection, opened and migration-checked from cold. Its short busy
    // timeout turns any write lock the review takes (the schema state, a write transaction) into an error.
    const readers = new AutomationStudioProjectDatabasePool({ rootDir: fixture.rootDir, busyTimeoutMs: 100 });
    await writer.database.run("begin immediate");
    try {
      const result = await pages(new AutomationStudioDatasetCaptureReadback(projects, readers, { responseBytes: 4096 }), ref.captureId);
      expect(result.length).toBeGreaterThan(1);
      expect(verifiedRecords(result)).toEqual([bytes]);
    } finally {
      await writer.database.run("rollback");
      await readers.closeAll();
      await writer.release();
    }
    const reopened = await fixture.pool.acquire("project.one");
    try { await expect(reopened.database.get("select status, updated_at_ms as updatedAt from automation_schema_state")).resolves.toEqual(before); }
    finally { await reopened.release(); }
  });

  it("splits one oversized stored chunk into bounded exact Unicode byte fragments", async () => {
    const store = await fixture.open();
    const ref = await beginCapture(store);
    const bytes = Buffer.from(JSON.stringify({ value: "\u00e9\ud83d\ude42".repeat(20000) }));
    await store.append(captureChunk(ref.captureId, 0, bytes));
    await store.finish(finishCapture(ref.captureId, bytes));
    const result = await pages(new AutomationStudioDatasetCaptureReadback(projects, fixture.pool, { responseBytes: 4096 }), ref.captureId);
    expect(result.length).toBeGreaterThan(20);
    const record = verifiedRecords(result)[0]!;
    expect(record).toEqual(bytes);
    expect(new TextDecoder("utf-8", { fatal: true }).decode(record)).toBe(bytes.toString("utf8"));
    expect(result.flatMap(page => page.fragments).every(fragment => fragment.sequence === 0 && fragment.digest === result[0]!.capture.receipt.digest)).toBe(true);
  });

  it("binds cursors to capture/project/head and explicitly expires them after collaborator restart", async () => {
    const store = await fixture.open();
    const first = await beginCapture(store);
    const bytes = Buffer.from(JSON.stringify({ value: "x".repeat(20000) }));
    await store.append(captureChunk(first.captureId, 0, bytes));
    const other = await beginCapture(store);
    const reader = new AutomationStudioDatasetCaptureReadback(projects, fixture.pool, { responseBytes: 4096 });
    const request = { projectId: "project.one", captureId: first.captureId };
    const initial = await reader.page(request);
    const cursor = initial.page.nextCursor!;
    expect(initial.capture.receipt).toMatchObject({ state: "incomplete", issues: ["capture.writing"] });
    expect(initial.capture.receipt).not.toHaveProperty("digest");
    const continued = await reader.page({ ...request, cursor });
    expect(continued.fragments[0]!.byteOffset).toBeGreaterThan(0);
    await expect(reader.page({ ...request, captureId: other.captureId, cursor })).rejects.toThrow(/^capture\.invalid_cursor$/u);
    await expect(reader.page({ ...request, projectId: "project.foreign", cursor })).rejects.toThrow(/^capture\.invalid_cursor$/u);
    await expect(reader.page({ ...request, cursor: `${cursor.slice(0, -2)}xx` })).rejects.toThrow(/^capture\.invalid_cursor$/u);
    await expect(reader.page({ ...request, cursor: "malformed private sentinel" })).rejects.toThrow(/^capture\.invalid_cursor$/u);
    await expect(new AutomationStudioDatasetCaptureReadback(projects, fixture.pool).page({ ...request, cursor })).rejects.toThrow(/^capture\.cursor_expired$/u);
    await store.finish(finishCapture(first.captureId, bytes));
    await expect(reader.page({ ...request, cursor })).rejects.toThrow(/^capture\.snapshot_changed$/u);
  });

  it("returns the real stored run and independent owner, preserves sources after derived deletion", async () => {
    const independent = await fixture.open();
    const own = await beginCapture(independent);
    const bytes = Buffer.from('{"value":"synthetic original"}');
    await independent.append(captureChunk(own.captureId, 0, bytes));
    await independent.finish(finishCapture(own.captureId, bytes));
    const lease = await fixture.pool.acquire("project.one");
    try {
      await lease.database.run("insert into flows (flow_id, name, scope_kind, visibility, origin, source_mode, status, created_at_ms, updated_at_ms) values ('flow.capture', 'Capture', 'project', 'project', 'user', 'visual', 'draft', 1, 1)");
      await lease.database.run("insert into runtime_runs (run_id, flow_id, flow_revision, status, trigger_kind, queued_at_ms, updated_at_ms) values ('run.capture', 'flow.capture', 1, 'running', 'manual', 1, 1)");
      const store = await fixture.open({ sessionId: "internal.session.not.disclosed", runId: "run.capture", nodeId: "node.actual", attemptId: "attempt.actual" });
      const ref = await beginCapture(store);
      await store.append(captureChunk(ref.captureId, 0, bytes));
      await store.finish(finishCapture(ref.captureId, bytes));
      await lease.database.run("delete from run_datasets where run_id = 'run.capture'");
      const reader = new AutomationStudioDatasetCaptureReadback(projects, fixture.pool);
      const page = await reader.page({ projectId: "project.one", captureId: ref.captureId, expectedRunId: "run.capture" });
      expect(page.capture.owner).toEqual({ runId: "run.capture", nodeId: "node.actual", attemptId: "attempt.actual" });
      expect(JSON.stringify(page)).not.toContain("internal.session.not.disclosed");
      expect(verifiedRecords([page])).toEqual([bytes]);
      await expect(reader.page({ projectId: "project.one", captureId: ref.captureId, expectedRunId: "run.forged" })).rejects.toThrow(/^capture\.run_mismatch$/u);
      expect((await reader.page({ projectId: "project.one", captureId: own.captureId, expectedRunId: null })).capture.owner.runId).toBeNull();
      await expect(reader.page({ projectId: "project.one", captureId: own.captureId, expectedRunId: "run.capture" })).rejects.toThrow(/^capture\.run_mismatch$/u);
    } finally { await lease.release(); }
  });

  it("keeps failed/open-record bytes and explicitly rejects missing chunks and oversized metadata", async () => {
    const store = await fixture.open();
    const ref = await beginCapture(store);
    const bytes = Buffer.from('{"unfinished":"synthetic');
    await store.append(captureChunk(ref.captureId, 0, bytes, 0, 0, false));
    const failed = await store.fail({ captureId: ref.captureId, issue: "source.interrupted" });
    const reader = new AutomationStudioDatasetCaptureReadback(projects, fixture.pool);
    const page = await reader.page({ projectId: "project.one", captureId: ref.captureId });
    expect(page.capture.receipt).toEqual(failed);
    expect(page.capture.receipt).not.toHaveProperty("digest");
    expect(page.page).toEqual({ exhausted: true, nextCursor: null });
    expect(Buffer.from(page.fragments[0]!.bytesBase64, "base64")).toEqual(bytes);
    const missing = await beginCapture(store);
    await store.append(captureChunk(missing.captureId, 0, Buffer.from("{}")));
    const lease = await fixture.pool.acquire("project.one");
    try { await lease.database.run("delete from dataset_capture_chunks where capture_id = ?", [missing.captureId]); }
    finally { await lease.release(); }
    await expect(reader.page({ projectId: "project.one", captureId: missing.captureId })).rejects.toThrow(/^capture\.chunk_missing$/u);
    const metadata = await beginCapture(store);
    await store.append(captureChunk(metadata.captureId, 0, Buffer.from("{}")));
    const finish = finishCapture(metadata.captureId, Buffer.from("{}"));
    await store.finish({ ...finish, state: "incomplete", issues: Array.from({ length: 100 }, (_, index) => `source.synthetic_issue_${index}`) });
    await expect(new AutomationStudioDatasetCaptureReadback(projects, fixture.pool, { responseBytes: 2048 }).page({ projectId: "project.one", captureId: metadata.captureId })).rejects.toThrow(/^capture\.readback_metadata_too_large$/u);
  });
});
