// @fluxiq-test-group real-sql
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AutomationStudioDatasetCaptureInventoryPage } from "@fluxiq/contracts/records";
import { AutomationStudioDatasetCaptureReadback } from "../index.ts";
import type { AutomationStudioProjectStore } from "../../../projects/index.ts";
import { beginCapture, captureChunk, captureFixture, finishCapture } from "../../../../../persistence/automation/project/dataset-captures/tests/fixture.ts";

let fixture: Awaited<ReturnType<typeof captureFixture>>;
const projects = { findProjectSummary: async () => ({}) } as unknown as AutomationStudioProjectStore;
beforeEach(async () => { fixture = await captureFixture(); });
afterEach(async () => { await fixture.close(); });

async function collect(reader: AutomationStudioDatasetCaptureReadback, input: { projectId: string; afterCheckpoint?: string; runId?: string | null }) {
  const captures: AutomationStudioDatasetCaptureInventoryPage["captures"] = [];
  let cursor: string | null = null;
  let checkpoint: string | undefined;
  const cursors = new Set<string>();
  do {
    const page = await reader.inventory({ ...input, cursor });
    expect(Buffer.byteLength(JSON.stringify({ ok: true, payload: page }))).toBeLessThanOrEqual(16 * 1024);
    if (checkpoint !== undefined) expect(page.checkpoint).toBe(checkpoint);
    checkpoint = page.checkpoint;
    captures.push(...page.captures);
    cursor = page.page.nextCursor;
    if (cursor !== null) {
      expect(cursors.has(cursor)).toBe(false);
      cursors.add(cursor);
    }
  } while (cursor !== null);
  expect(new Set(captures.map(head => head.receipt.captureId)).size).toBe(captures.length);
  return { captures, checkpoint: checkpoint!, pageCount: cursors.size + 1 };
}

describe("authenticated source inventory checkpoints", () => {
  it("inventories1002 new heads after a baseline, including late hierarchy/logical writing/failed sources", async () => {
    const store = await fixture.open({ sessionId: "private.session.identity" });
    const old = await beginCapture(store);
    const reader = new AutomationStudioDatasetCaptureReadback(projects, fixture.pool, { responseBytes: 16 * 1024 });
    const baseline = await reader.inventory({ projectId: "project.one" });
    const ids: string[] = [];
    for (let index = 0; index < 1002; index += 1) {
      const ref = await store.begin({ datasetId: "data.one", sourceKey: `source.${index}`, schemaKey: index % 2 ? "source.records.v1" : "source.hierarchy.v1", mediaType: "application/json" });
      ids.push(ref.captureId);
      if (index === 0) {
        const bytes = Buffer.from("{}");
        await store.append(captureChunk(ref.captureId, 0, bytes));
        await store.finish(finishCapture(ref.captureId, bytes));
      } else if (index === 1) await store.fail({ captureId: ref.captureId, issue: "source.interrupted" });
    }
    // Ordinary progress on an older writer must not move its membership fence.
    await store.append(captureChunk(old.captureId, 0, Buffer.from("{}")));
    const result = await collect(reader, { projectId: "project.one", afterCheckpoint: baseline.checkpoint });
    expect(result.pageCount).toBeGreaterThan(1);
    expect(result.captures.map(head => head.receipt.captureId)).toEqual(ids);
    expect(result.captures.at(-1)!.source.sourceKey).toBe("source.1001");
    expect(result.captures.map(head => head.receipt.state).slice(0, 3)).toEqual(["complete", "failed", "incomplete"]);
    expect(result.captures.every(head => head.owner.runId === null)).toBe(true);
    expect(new Set(result.captures.map(head => head.source.schemaKey))).toEqual(new Set(["source.records.v1", "source.hierarchy.v1"]));
    const payload = Buffer.from(result.checkpoint.split(".")[1]!, "base64url").toString("utf8");
    expect(payload).not.toMatch(/private\.session|scope_key|rowid|source\.1001/u);
    expect((await reader.inventory({ projectId: "project.one", afterCheckpoint: result.checkpoint })).captures).toEqual([]);
  });

  it("supports empty projects and actual omitted/null/run filters without relabeling ownership", async () => {
    const reader = new AutomationStudioDatasetCaptureReadback(projects, fixture.pool, { responseBytes: 16 * 1024 });
    expect(await reader.inventory({ projectId: "project.one" })).toMatchObject({ captures: [], page: { exhausted: true, nextCursor: null } });
    const independent = await fixture.open();
    const own = await beginCapture(independent);
    const lease = await fixture.pool.acquire("project.one");
    try {
      await lease.database.run("insert into flows (flow_id, name, scope_kind, visibility, origin, source_mode, status, created_at_ms, updated_at_ms) values ('flow.capture', 'Capture', 'project', 'project', 'user', 'visual', 'draft', 1, 1)");
      await lease.database.run("insert into runtime_runs (run_id, flow_id, flow_revision, status, trigger_kind, queued_at_ms, updated_at_ms) values ('run.capture', 'flow.capture', 1, 'running', 'manual', 1, 1)");
    } finally { await lease.release(); }
    const run = await fixture.open({ sessionId: "private.run.session", runId: "run.capture" });
    const owned = await beginCapture(run);
    expect((await collect(reader, { projectId: "project.one" })).captures.map(head => head.receipt.captureId)).toEqual([own.captureId, owned.captureId]);
    expect((await collect(reader, { projectId: "project.one", runId: null })).captures.map(head => head.receipt.captureId)).toEqual([own.captureId]);
    expect((await collect(reader, { projectId: "project.one", runId: "run.capture" })).captures.map(head => head.receipt.captureId)).toEqual([owned.captureId]);
    expect((await collect(reader, { projectId: "project.one", runId: "run.missing" })).captures).toEqual([]);
  });

  it("rejects foreign, tampered, cross-kind, changed-filter and restart tokens without silent restarts", async () => {
    const store = await fixture.open();
    const first = await beginCapture(store);
    const bytes = Buffer.from(JSON.stringify({ value: "synthetic".repeat(10000) }));
    await store.append(captureChunk(first.captureId, 0, bytes));
    for (let index = 0; index < 30; index += 1) await beginCapture(store);
    const reader = new AutomationStudioDatasetCaptureReadback(projects, fixture.pool, { responseBytes: 4096 });
    const inventory = await reader.inventory({ projectId: "project.one" });
    const cursor = inventory.page.nextCursor!;
    const page = await reader.page({ projectId: "project.one", captureId: first.captureId });
    expect(page.page.nextCursor).not.toBeNull();
    await expect(reader.inventory({ projectId: "project.foreign", afterCheckpoint: inventory.checkpoint })).rejects.toThrow(/^capture\.invalid_cursor$/u);
    await expect(reader.inventory({ projectId: "project.one", afterCheckpoint: `${inventory.checkpoint.slice(0, -2)}xx` })).rejects.toThrow(/^capture\.invalid_cursor$/u);
    await expect(reader.inventory({ projectId: "project.one", cursor, runId: null })).rejects.toThrow(/^capture\.invalid_cursor$/u);
    await expect(reader.inventory({ projectId: "project.one", cursor: inventory.checkpoint })).rejects.toThrow(/^capture\.invalid_cursor$/u);
    await expect(reader.inventory({ projectId: "project.one", afterCheckpoint: cursor })).rejects.toThrow(/^capture\.invalid_cursor$/u);
    await expect(reader.inventory({ projectId: "project.one", cursor: page.page.nextCursor })).rejects.toThrow(/^capture\.invalid_cursor$/u);
    await expect(reader.page({ projectId: "project.one", captureId: first.captureId, cursor: inventory.checkpoint })).rejects.toThrow(/^capture\.invalid_cursor$/u);
    await expect(reader.page({ projectId: "project.one", captureId: first.captureId, cursor })).rejects.toThrow(/^capture\.invalid_cursor$/u);
    await expect(new AutomationStudioDatasetCaptureReadback(projects, fixture.pool).inventory({ projectId: "project.one", afterCheckpoint: inventory.checkpoint })).rejects.toThrow(/^capture\.cursor_expired$/u);
  });

  it("expires fences on deleted/recreated immutable identities and reordered membership", async () => {
    const store = await fixture.open();
    const first = await beginCapture(store);
    const second = await beginCapture(store);
    const reader = new AutomationStudioDatasetCaptureReadback(projects, fixture.pool);
    const baseline = await reader.inventory({ projectId: "project.one" });
    const lease = await fixture.pool.acquire("project.one");
    try {
      // Same id and ordering still cannot conceal a different creation identity.
      await lease.database.run("update dataset_captures set created_at_ms = created_at_ms + 1 where capture_id = ?", [first.captureId]);
      await expect(reader.inventory({ projectId: "project.one", afterCheckpoint: baseline.checkpoint })).rejects.toThrow(/^capture\.checkpoint_expired$/u);
      const refreshed = await reader.inventory({ projectId: "project.one" });
      await lease.database.run("delete from dataset_captures where capture_id = ?", [second.captureId]);
      await beginCapture(store);
      await expect(reader.inventory({ projectId: "project.one", afterCheckpoint: refreshed.checkpoint })).rejects.toThrow(/^capture\.checkpoint_expired$/u);
      const reordered = await reader.inventory({ projectId: "project.one" });
      await lease.database.run("update dataset_captures set rowid = rowid + 100");
      await expect(reader.inventory({ projectId: "project.one", afterCheckpoint: reordered.checkpoint })).rejects.toThrow(/^capture\.checkpoint_expired$/u);
    } finally { await lease.release(); }
  });

  it("expires a cursor on deletion during paging and handles VACUUM by ordered-identity truth", async () => {
    const store = await fixture.open();
    const ids: string[] = [];
    for (let index = 0; index < 30; index += 1) ids.push((await beginCapture(store)).captureId);
    const reader = new AutomationStudioDatasetCaptureReadback(projects, fixture.pool, { responseBytes: 4096 });
    const initial = await reader.inventory({ projectId: "project.one" });
    const lease = await fixture.pool.acquire("project.one");
    try {
      await lease.database.run("delete from dataset_captures where capture_id = ?", [ids.at(-1)]);
      await expect(reader.inventory({ projectId: "project.one", cursor: initial.page.nextCursor })).rejects.toThrow(/^capture\.checkpoint_expired$/u);
      await lease.database.run("update dataset_captures set rowid = rowid + 1000");
      const baseline = await reader.inventory({ projectId: "project.one" });
      const before = await lease.database.all("select rowid, capture_id from dataset_captures order by rowid");
      await lease.database.run("vacuum");
      const after = await lease.database.all("select rowid, capture_id from dataset_captures order by rowid");
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        await expect(reader.inventory({ projectId: "project.one", afterCheckpoint: baseline.checkpoint })).rejects.toThrow(/^capture\.checkpoint_expired$/u);
      } else expect((await reader.inventory({ projectId: "project.one", afterCheckpoint: baseline.checkpoint })).captures).toEqual([]);
    } finally { await lease.release(); }
  });
});
