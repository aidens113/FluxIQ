// @fluxiq-test-group real-sql
// The run summary index answers each Flow's newest run in one query (`onePerFlow`), so a list of every Flow with its
// newest run is one read however many Flows there are and however far behind a Flow's last run is.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { SQLiteRepository, createRecord } from "../../../../persistence/repository/sqlite-repository.ts";
import { AutomationStudioSummaryStore } from "../store.ts";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 })));
});

async function indexOf(runs: { runId: string; flowId: string; startedAt: number; status?: string }[]): Promise<SQLiteRepository<JsonObject>> {
  const root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-run-listing-"));
  roots.push(root);
  const repository = new SQLiteRepository<JsonObject>({ rootDir: root, kind: "flow.runs", layoutVersion: 1 });
  for (const run of runs) await repository.put(createRecord({ id: run.runId, kind: "flow.runs", data: { status: "succeeded", ...run } }));
  return repository;
}

// The listing reads nothing of the store but the repository it is handed.
const listing = Object.create(AutomationStudioSummaryStore.prototype) as AutomationStudioSummaryStore;

describe("AutomationStudioSummaryStore.listSqlFlowRunSummaryPage", () => {
  it("B-12: lists one run of each Flow, the first the order gives it, and counts Flows", async () => {
    const busy = Array.from({ length: 120 }, (_, index) => ({ runId: `run.busy.${String(index).padStart(3, "0")}`, flowId: "flow.busy", startedAt: 1_000 + index }));
    const repository = await indexOf([
      { runId: "run.quiet.old", flowId: "flow.quiet", startedAt: 5 },
      { runId: "run.quiet.new", flowId: "flow.quiet", startedAt: 10, status: "failed" },
      ...busy
    ]);
    const newest = await listing.listSqlFlowRunSummaryPage(repository, { sort: "started", direction: "desc", onePerFlow: true, limit: 100, offset: 0 });
    expect(newest.total).toBe(2);
    expect(newest.runs.map((run) => run.runId)).toEqual(["run.busy.119", "run.quiet.new"]);
    const oldest = await listing.listSqlFlowRunSummaryPage(repository, { sort: "started", direction: "asc", onePerFlow: true, limit: 100, offset: 0 });
    expect(oldest.runs.map((run) => run.runId)).toEqual(["run.quiet.old", "run.busy.000"]);
    // A filter applies before the one run is chosen, and pages never share a Flow.
    const succeeded = await listing.listSqlFlowRunSummaryPage(repository, { status: "succeeded", sort: "started", direction: "desc", onePerFlow: true, limit: 1, offset: 1 });
    expect(succeeded).toMatchObject({ total: 2, runs: [{ runId: "run.quiet.old" }] });
  });

  it("lists every run when one of each Flow is not asked for", async () => {
    const repository = await indexOf([
      { runId: "run.a.1", flowId: "flow.a", startedAt: 1 },
      { runId: "run.a.2", flowId: "flow.a", startedAt: 2 },
      { runId: "run.b.1", flowId: "flow.b", startedAt: 3 }
    ]);
    const page = await listing.listSqlFlowRunSummaryPage(repository, { sort: "started", direction: "desc", limit: 100, offset: 0 });
    expect(page.total).toBe(3);
    expect(page.runs.map((run) => run.runId)).toEqual(["run.b.1", "run.a.2", "run.a.1"]);
  });
});
