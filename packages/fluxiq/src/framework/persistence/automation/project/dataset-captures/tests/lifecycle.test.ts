// @fluxiq-test-group real-sql
import { afterEach, beforeEach, expect, it } from "vitest";
import { AutomationStudioProjectDatasetCaptureReader } from "../index.ts";
import { beginCapture, captureChunk, captureFixture, finishCapture } from "./fixture.ts";

let fixture: Awaited<ReturnType<typeof captureFixture>>;
const readers: AutomationStudioProjectDatasetCaptureReader[] = [];
beforeEach(async () => { fixture = await captureFixture(); });
afterEach(async () => {
  for (const reader of readers.splice(0)) await reader.close();
  await fixture.close();
});

it("gives a trusted same-project reader prior-run originals without widening writer ownership", async () => {
  const original = await fixture.open({ sessionId: "session.original", nodeId: "node.original", attemptId: "attempt.original" });
  const ref = await beginCapture(original);
  const bytes = Buffer.from('{"value":"original"}');
  await original.append(captureChunk(ref.captureId, 0, bytes));
  const receipt = await original.finish(finishCapture(ref.captureId, bytes));
  const later = await fixture.open({ sessionId: "session.repair", nodeId: "node.repair", attemptId: "attempt.repair" });
  expect(await later.getReceipt(ref.captureId)).toBeNull();
  await expect(later.append(captureChunk(ref.captureId, 1, bytes))).rejects.toThrow("capture.not_found");
  const reader = await AutomationStudioProjectDatasetCaptureReader.open({ pool: fixture.pool, projectId: "project.one" });
  readers.push(reader);
  expect(await reader.getReceipt(ref.captureId)).toEqual(receipt);
  const chunks: string[] = [];
  for await (const chunk of reader.chunks(ref)) chunks.push(chunk.bytesBase64);
  expect(chunks).toEqual([bytes.toString("base64")]);
  expect("append" in reader).toBe(false);
  const foreign = await AutomationStudioProjectDatasetCaptureReader.open({ pool: fixture.pool, projectId: "project.foreign" });
  readers.push(foreign);
  expect(await foreign.getReceipt(ref.captureId)).toBeNull();
  await expect(async () => { for await (const _chunk of foreign.chunks(ref)) { /* Exhaust the denied stream. */ } }).rejects.toThrow("capture.not_found");
});

it("deletes run-owned captures and chunks with their run while leaving independent originals intact", async () => {
  const independent = await fixture.open();
  const own = await beginCapture(independent);
  const bytes = Buffer.from("{}");
  await independent.append(captureChunk(own.captureId, 0, bytes));
  const lease = await fixture.pool.acquire("project.one");
  try {
    await lease.database.run("insert into flows (flow_id, name, scope_kind, visibility, origin, source_mode, status, created_at_ms, updated_at_ms) values ('flow.capture', 'Capture', 'project', 'project', 'user', 'visual', 'draft', 1, 1)");
    await lease.database.run("insert into runtime_runs (run_id, flow_id, flow_revision, status, trigger_kind, queued_at_ms, updated_at_ms) values ('run.capture', 'flow.capture', 1, 'running', 'manual', 1, 1)");
    const run = await fixture.open({ sessionId: "session.run", runId: "run.capture" });
    const captured = await beginCapture(run);
    await run.append(captureChunk(captured.captureId, 0, bytes));
    await run.finish(finishCapture(captured.captureId, bytes));
    // Typed answer deletion has no reference to source-capture ownership.
    await lease.database.run("delete from run_datasets where run_id = 'run.capture'");
    expect(await run.getReceipt(captured.captureId)).toMatchObject({ state: "complete" });
    await lease.database.run("delete from runtime_runs where run_id = 'run.capture'");
    expect(await run.getReceipt(captured.captureId)).toBeNull();
    expect(await lease.database.get("select count(*) as count from dataset_capture_chunks where capture_id = ?", [captured.captureId])).toEqual({ count: 0 });
    expect(await independent.getReceipt(own.captureId)).toMatchObject({ recordCount: 1 });
  } finally { await lease.release(); }
});

it("refuses an unknown run without leaving a fake durable source capture", async () => {
  const store = await fixture.open({ sessionId: "session.one", runId: "run.missing" });
  await expect(beginCapture(store)).rejects.toThrow("capture.storage_failed");
  const lease = await fixture.pool.acquire("project.one");
  try { expect(await lease.database.get("select count(*) as count from dataset_captures")).toEqual({ count: 0 }); }
  finally { await lease.release(); }
});
