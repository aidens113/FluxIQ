// @fluxiq-test-group real-sql
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { serializeAutomationStudioRecordJson, type AutomationStudioRecordSourceLineage } from "@fluxiq/contracts/records";
import type { JsonValue } from "../../../../../core/index.ts";
import { AutomationStudioProjectAdministration } from "../administration.ts";
import { AutomationStudioProjectDatabasePool } from "../database.ts";
import { AutomationStudioProjectDatasetCaptureStore } from "../dataset-captures/index.ts";
import { AutomationStudioProjectRunDatasetStore, type AutomationStudioRunDatasetBatch } from "../run-dataset-store.ts";
import { AutomationStudioProjectRuntimeStreamStore } from "../runtime-stream-store.ts";

const PROJECT = "source.project";
const RUN = "source.run";
let rootDir: string;
let pool: AutomationStudioProjectDatabasePool;
let store: AutomationStudioProjectRunDatasetStore;

beforeEach(async () => {
  rootDir = await mkdtemp(path.join(os.tmpdir(), "dataset-source-"));
  pool = new AutomationStudioProjectDatabasePool({ rootDir });
  const admin = await AutomationStudioProjectAdministration.open({ pool, projectId: PROJECT });
  await admin.close();
  const lease = await pool.acquire(PROJECT);
  try {
    await lease.database.run("insert into flows (flow_id, name, scope_kind, visibility, origin, source_mode, status, created_at_ms, updated_at_ms) values ('source.flow', 'Flow', 'project', 'project', 'user', 'visual', 'draft', 1, 1)");
  } finally { await lease.release(); }
  const runtime = await AutomationStudioProjectRuntimeStreamStore.open({ pool, projectId: PROJECT });
  await runtime.upsertRunSummary({ schemaVersion: "0.1", runId: RUN, flowId: "source.flow", projectId: PROJECT, status: "succeeded", startedAt: 1, finishedAt: 2, updatedAt: 2, routeDecisionCount: 0, subflowEntryCount: 0, actionAttemptCount: 0, interventionCount: 0, adaptationCount: 0 });
  await runtime.close();
  store = await AutomationStudioProjectRunDatasetStore.open({ pool, projectId: PROJECT });
});
afterEach(async () => {
  await store?.close();
  await pool?.closeAll();
  if (path.dirname(path.resolve(rootDir)) !== path.resolve(os.tmpdir()) || !path.basename(rootDir).startsWith("dataset-source-")) throw new Error("test root mismatch");
  await rm(rootDir, { recursive: true, force: true });
});

it("archives exact verified source versions across replacement, discard and derived deletion until run deletion", async () => {
  const first = await capture("one");
  const second = await capture("two");
  await expect(store.appendBatch(batch(first))).resolves.toMatchObject({ sourceState: "complete", sourceCaptureCount: 1 });
  await store.processRunDatasets(RUN);
  await expect(store.appendBatch(batch(second))).resolves.toMatchObject({ recordCount: 1, sourceState: "complete", sourceCaptureCount: 1 });
  expect((await store.readBatchEvidence(RUN))[0]?.source).toEqual(second);
  const lease = await pool.acquire(PROJECT);
  try {
    expect(await lease.database.all("select count(*) as count from run_dataset_source_archive")).toEqual([{ count: 2 }]);
    await store.discardBatches(RUN, ["read"]);
    await store.deleteRunDatasets(RUN);
    expect(await lease.database.all("select count(*) as count from dataset_captures")).toEqual([{ count: 2 }]);
    expect(await lease.database.all("select count(*) as count from run_dataset_source_archive")).toEqual([{ count: 2 }]);
    await lease.database.run("delete from runtime_runs where run_id = ?", [RUN]);
    expect(await lease.database.all("select count(*) as count from run_dataset_source_archive")).toEqual([{ count: 0 }]);
    expect(await lease.database.all("select count(*) as count from dataset_captures")).toEqual([{ count: 0 }]);
  } finally { await lease.release(); }
});

it("rejects forged source receipts atomically and keeps incomplete coverage explicit", async () => {
  const source = await capture("partial", "incomplete");
  const forged = { ...source, sourceState: "complete" as const };
  await expect(store.appendBatch(batch(forged))).rejects.toThrow("dataset.source_invalid");
  expect(await store.listDatasets(RUN)).toEqual([]);
  await expect(store.appendBatch(batch(source))).resolves.toMatchObject({ sourceState: "incomplete", sourceCaptureCount: 1 });
  const altered = { ...source, datasetCaptures: source.datasetCaptures.map((receipt) => ({ ...receipt, byteCount: receipt.byteCount + 1 })) };
  await expect(store.appendBatch(batch(altered))).rejects.toThrow("dataset.source_invalid");
  expect((await store.readBatchEvidence(RUN))[0]?.source).toEqual(source);
});

it("labels rows without original capture metadata as legacy_unknown", async () => {
  const value = batch();
  await expect(store.appendBatch(value)).resolves.toMatchObject({ sourceState: "legacy_unknown", sourceCaptureCount: 0 });
  expect((await store.readBatchEvidence(RUN))[0]?.source).toEqual({ datasetCaptures: [], sourceState: "legacy_unknown" });
});

it("retains and processes large deeply nested JSON without recursive serialization or a row-size ceiling", async () => {
  let value: JsonValue = { text: "tail".repeat(20_000) };
  for (let depth = 0; depth < 12_000; depth += 1) value = { child: value };
  const input = batch();
  input.schema = { schemaVersion: "0.1", fields: [{ id: "payload", label: "Payload", valueType: "json" }] };
  input.rows = [{ payload: value }];
  await store.appendBatch(input);
  await store.appendBatch(input);
  await store.processRunDatasets(RUN);
  const page = await store.getPage({ runId: RUN, datasetId: "result" });
  expect(page?.summary.recordCount).toBe(1);
  expect(serializeAutomationStudioRecordJson(page?.rows[0]?.payload)).toBe(serializeAutomationStudioRecordJson(value));
});

function batch(source?: AutomationStudioRecordSourceLineage): AutomationStudioRunDatasetBatch {
  return { runId: RUN, datasetId: "result", nodeId: "read", attemptId: "read", batchKey: "read", schema: { schemaVersion: "0.1", fields: [{ id: "value", label: "Value", valueType: "string" }] }, schemaDigest: "synthetic", writeMode: "append", rows: [{ value: "selected" }], invalidCount: 0, truncated: false, source };
}

async function capture(value: string, state: "complete" | "incomplete" = "complete"): Promise<AutomationStudioRecordSourceLineage> {
  const writer = await AutomationStudioProjectDatasetCaptureStore.open({ pool, projectId: PROJECT, scope: { sessionId: "source.session", runId: RUN } });
  try {
    const ref = await writer.begin({ datasetId: "source", sourceKey: "source.command", schemaKey: "synthetic.rows.v1", mediaType: "application/json" });
    const bytes = Buffer.from(JSON.stringify({ value }));
    const digest = createHash("sha256").update(bytes).digest("hex");
    await writer.append({ captureId: ref.captureId, sequence: 0, recordIndex: 0, partIndex: 0, finalPart: true, bytesBase64: bytes.toString("base64"), digest });
    const receipt = await writer.finish({ captureId: ref.captureId, recordCount: 1, chunkCount: 1, byteCount: bytes.length, digest, state, exclusions: { count: 0, reasons: [] }, issues: state === "incomplete" ? ["source.gap"] : [] });
    return { recordsCapture: ref, datasetCaptures: [receipt], sourceState: state, selection: { limit: 1 } };
  } finally { await writer.close(); }
}
