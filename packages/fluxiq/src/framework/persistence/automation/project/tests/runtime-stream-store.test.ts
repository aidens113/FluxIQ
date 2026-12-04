// @fluxiq-test-group real-sql
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AutomationStudioRecordSchema, AutomationStudioRunDatasetSummary } from "@fluxiq/contracts/automation";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AutomationStudioFlowDocument, AutomationStudioFlowRunDetail, AutomationStudioRuntimeSession, StateSnapshot } from "../../../../../flows/authoring/model/index.ts";
import { AUTOMATION_STUDIO_WITHHELD_VALUE, type AutomationStudioNodeAttemptTrace } from "../../../../automation-service/executor/index.ts";
import { flowRunSummaryWithInterventionSummaries, runtimeSessionToFlowRunDetail } from "../../../../automation-service/service/summaries/index.ts";
import { AutomationStudioProjectAdministration } from "../administration.ts";
import { AutomationStudioProjectDatabasePool } from "../database.ts";
import { AutomationStudioProjectRunDatasetStore, type AutomationStudioRunDatasetBatch } from "../run-dataset-store.ts";
import { AutomationStudioProjectRuntimeStreamStore, type AutomationStudioRuntimeStreamEvent } from "../runtime-stream-store.ts";

// This file writes about 158 MB, for the million-event stream case, which is
// one reason it keeps its scratch root in the OS temp directory: on a slow
// working disk the case took 50 to 62 s against its 60 s budget, and on the OS
// disk it takes about a third of that. Everything the case proves is about
// sequence order, not disk location.
//
// Each test gets its own root, and every pool it opens is closed after it,
// passed or not. With one shared root, a test that timed out left its
// databases open and still writing, so every later test failed with EBUSY
// removing a `-shm` it could not delete. Closing the pool also stops such a
// writer: a closing pool refuses the next acquire.
let rootDir: string;
const pools = new Set<AutomationStudioProjectDatabasePool>();

function openPool(): AutomationStudioProjectDatabasePool {
  const pool = new AutomationStudioProjectDatabasePool({ rootDir });
  pools.add(pool);
  return pool;
}

describe("AutomationStudioProjectRuntimeStreamStore", () => {
  beforeEach(async () => {
    rootDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-automation-studio-project-runtime-stream-store-test-"));
  });

  afterEach(async () => {
    await Promise.all([...pools].map((pool) => pool.closeAll()));
    pools.clear();
    await rm(rootDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  });

  it("B-12: lists the newest run of each Flow in one read, however far behind the project's newest a Flow's last run is", async () => {
    const pool = openPool();
    for (const flowId of ["flow.busy", "flow.quiet", "flow.never"]) await seedFlow(pool, "project.runtime", flowId);
    const store = await AutomationStudioProjectRuntimeStreamStore.open({ pool, projectId: "project.runtime" });
    await store.upsertRunSummary(runOf("flow.quiet", "run.quiet.old", 5));
    await store.upsertRunSummary(runOf("flow.quiet", "run.quiet.new", 10));
    for (let index = 0; index < 150; index += 1) await store.upsertRunSummary(runOf("flow.busy", `run.busy.${String(index).padStart(3, "0")}`, 1_000 + index));

    const newest = await store.listRunSummaries({ onePerFlow: true, sort: "updated", direction: "desc", limit: 100, offset: 0 });
    expect(newest.total).toBe(2);
    expect(newest.runs.map((run) => [run.flowId, run.runId])).toEqual([["flow.busy", "run.busy.149"], ["flow.quiet", "run.quiet.new"]]);
    // The plain listing's first page of 100 never reaches the quiet Flow's run.
    const plain = await store.listRunSummaries({ sort: "updated", direction: "desc", limit: 100, offset: 0 });
    expect(plain.total).toBe(152);
    expect(plain.runs.some((run) => run.flowId === "flow.quiet")).toBe(false);
    // Pages of one run for each Flow never share a Flow, and a filter applies before the one is chosen.
    const second = await store.listRunSummaries({ onePerFlow: true, sort: "updated", direction: "desc", limit: 1, offset: 1 });
    expect(second.runs.map((run) => run.runId)).toEqual(["run.quiet.new"]);
    const oldest = await store.listRunSummaries({ onePerFlow: true, sort: "updated", direction: "asc", limit: 10, offset: 0 });
    expect(oldest.runs.map((run) => run.runId)).toEqual(["run.quiet.old", "run.busy.000"]);
    const one = await store.listRunSummaries({ onePerFlow: true, flowId: "flow.quiet", limit: 10, offset: 0 });
    expect(one).toMatchObject({ total: 1, runs: [{ runId: "run.quiet.new" }] });
    await store.close();
  });

  it("stores run summaries and one ordered runtime event stream without legacy JSONL rewrites", async () => {
    const pool = openPool();
    await seedFlow(pool, "project.runtime", "flow.checkout");
    const store = await AutomationStudioProjectRuntimeStreamStore.open({ pool, projectId: "project.runtime" });
    await store.putRunDetail({
      schemaVersion: "0.1",
      summary: runSummary({ actionAttemptCount: 2 }),
      routeDecisions: [{ decisionId: "route.1", routerId: "router.default", selectedRuleId: "rule.a", decidedAt: 20 }],
      subflows: [{ entryId: "subflow.1", subflowId: "subflow.checkout", enteredAt: 30, status: "succeeded" }],
      actionAttempts: [action("attempt.1", 1, 40), action("attempt.2", 2, 50)],
      recoveryAttempts: [{ recoveryId: "recovery.1", attemptId: "attempt.2", nodeId: "node.2", candidateCount: 1, status: "selected", createdAt: 55 }],
      interventions: [],
      adaptationIds: [],
      changeProposalIds: []
    });

    await expect(store.listRunSummaries({ flowId: "flow.checkout", limit: 10, offset: 0 })).resolves.toMatchObject({ total: 1, runs: [{ runId: "run.checkout", actionAttemptCount: 2 }] });
    await expect(store.listRuntimeEvents({ runId: "run.checkout", afterSequence: 0, limit: 3 })).resolves.toMatchObject({ events: [{ eventKind: "run_summary" }, { eventKind: "route_decision" }, { eventKind: "subflow_execution" }], hasMore: true, lastSequence: 3 });
    await expect(store.listRunActions({ runId: "run.checkout", limit: 1, offset: 1 })).resolves.toMatchObject({ total: 2, actions: [{ attemptId: "attempt.2" }] });
    await expect(readFile(path.join(rootDir, "projects", "project.runtime", "runtime", "runs", "run.checkout", "actions.jsonl"), "utf8")).rejects.toThrow();
    await store.close();
    await pool.closeAll();
  });

  it("stores each handler execution as a handler_execution event and folds it back into handlerExecutions", async () => {
    const pool = openPool();
    await seedFlow(pool, "project.runtime", "flow.checkout");
    const store = await AutomationStudioProjectRuntimeStreamStore.open({ pool, projectId: "project.runtime" });
    const handlerExecutions: NonNullable<AutomationStudioFlowRunDetail["handlerExecutions"]> = [
      { executionId: "handler.1", handlerId: "handler.dismiss-popup", event: "before", framePath: ["inv.root"], nodeId: "node.1", disposition: { kind: "resume" }, outcome: "succeeded", startedAt: 42, finishedAt: 44 },
      { executionId: "handler.2", handlerId: "handler.sign-in", event: "fail", framePath: ["inv.root", "inv.checkout"], nodeId: "node.2", incidentId: "incident.1", disposition: { kind: "route", checkpointId: "checkpoint.cart" }, outcome: "failed", startedAt: 56 }
    ];
    await store.putRunDetail({ ...emptyRunDetail("run.checkout"), summary: runSummary({ actionAttemptCount: 2 }), actionAttempts: [action("attempt.1", 1, 40), action("attempt.2", 2, 50)], handlerExecutions });

    const page = await store.listRuntimeEvents({ runId: "run.checkout", afterSequence: 0, limit: 10 });
    expect(page.events.filter((event) => event.eventKind === "handler_execution").map((event) => [event.entityId, event.status])).toEqual([["handler.dismiss-popup", "succeeded"], ["handler.sign-in", "failed"]]);
    await expect(store.getRunDetail("run.checkout")).resolves.toMatchObject({ handlerExecutions });
    await store.close();
    await pool.closeAll();
  });

  it("writes no handlerExecutions for a run in which no handler ran", async () => {
    const pool = openPool();
    await seedFlow(pool, "project.runtime", "flow.checkout");
    const store = await AutomationStudioProjectRuntimeStreamStore.open({ pool, projectId: "project.runtime" });
    await store.putRunDetail(emptyRunDetail("run.checkout"));
    await expect(store.getRunDetail("run.checkout")).resolves.not.toHaveProperty("handlerExecutions");
    await store.close();
    await pool.closeAll();
  });

  it("lists run summaries from SQL metadata without reading event chunk payloads", async () => {
    const pool = openPool();
    await seedFlow(pool, "project.runtime", "flow.checkout");
    const store = await AutomationStudioProjectRuntimeStreamStore.open({ pool, projectId: "project.runtime" });
    await store.putRunDetail({
      schemaVersion: "0.1",
      summary: runSummary({ actionAttemptCount: 3, updatedAt: 123 }),
      routeDecisions: [{ decisionId: "route.1", routerId: "router.default", selectedRuleId: "rule.a", decidedAt: 20 }],
      subflows: [],
      actionAttempts: [action("attempt.1", 1, 40), action("attempt.2", 2, 50), action("attempt.3", 3, 60)],
      recoveryAttempts: [],
      interventions: [],
      adaptationIds: [],
      changeProposalIds: []
    });

    await rm(path.join(rootDir, "projects", "project.runtime", "objects"), { recursive: true, force: true });

    await expect(store.listRunSummaries({ flowId: "flow.checkout", limit: 10, offset: 0 })).resolves.toMatchObject({
      total: 1,
      runs: [{ runId: "run.checkout", actionAttemptCount: 3 }]
    });
    await store.close();
    await pool.closeAll();
  });

  it("pages scalar action summaries and loads action and event JSON only on demand", async () => {
    const pool = openPool();
    await seedFlow(pool, "project.runtime", "flow.checkout");
    const store = await AutomationStudioProjectRuntimeStreamStore.open({ pool, projectId: "project.runtime" });
    const detailedAction = {
      ...action("attempt.detail", 1, 40),
      route: "success",
      comparisonStatus: "matched",
      message: "Clicked the checkout button",
      effects: [{ kind: "dom", selector: "#checkout" }],
      evidence: [{ evidenceId: "evidence.one" }]
    };
    await store.putRunDetail({
      schemaVersion: "0.1",
      summary: runSummary({ actionAttemptCount: 2 }),
      routeDecisions: [],
      subflows: [],
      actionAttempts: [detailedAction, action("attempt.second", 2, 50)],
      recoveryAttempts: [],
      interventions: [],
      adaptationIds: [],
      changeProposalIds: []
    });

    const firstPage = await store.listRunActions({ runId: "run.checkout", limit: 1 });
    expect(firstPage).toMatchObject({ total: 2, hasMore: true, actions: [{ attemptId: "attempt.detail", definitionId: "action.click", route: "success", comparisonStatus: "matched", message: "Clicked the checkout button", durationMs: 5, metadata: { summaryOnly: true } }] });
    expect(firstPage.actions[0]).not.toHaveProperty("effects");
    expect(firstPage.actions[0]).not.toHaveProperty("evidence");
    const repairLease = await pool.acquire("project.runtime");
    await repairLease.database.run("update runtime_action_summaries set definition_id = 'unknown' where run_id = ? and attempt_id = ?", ["run.checkout", "attempt.detail"]);
    await repairLease.release();
    await expect(store.listRunActions({ runId: "run.checkout", limit: 1 })).resolves.toMatchObject({ actions: [{ attemptId: "attempt.detail", definitionId: "action.click" }] });
    await expect(store.listRunActions({ runId: "run.checkout", limit: 1, cursor: firstPage.nextCursor })).resolves.toMatchObject({ actions: [{ attemptId: "attempt.second", definitionId: "action.click" }], hasMore: false });
    await expect(store.getRunActionDetail({ runId: "run.checkout", attemptId: "attempt.detail" })).resolves.toMatchObject({ effects: [{ selector: "#checkout" }], evidence: [{ evidenceId: "evidence.one" }] });

    const events = await store.listRuntimeEvents({ runId: "run.checkout", afterSequence: 0, limit: 20, includePayload: false });
    const compactEvent = events.events.find((event) => event.entityId === "attempt.detail");
    expect(compactEvent).toBeDefined();
    expect(compactEvent).not.toHaveProperty("payload");
    await expect(store.getRuntimeEventDetail({ runId: "run.checkout", sequence: compactEvent!.sequence })).resolves.toMatchObject({ payload: { attemptId: "attempt.detail", effects: [{ selector: "#checkout" }] } });
    await store.close();
    await pool.closeAll();
  });

  it("stores recording summaries and recording timelines as chunk streams", async () => {
    const pool = openPool();
    await seedProject(pool, "project.recording");
    const store = await AutomationStudioProjectRuntimeStreamStore.open({ pool, projectId: "project.recording" });
    await store.putRecording({
      schemaVersion: "0.1",
      recordingId: "recording.checkout",
      taskId: "task.checkout",
      startedAt: 10,
      endedAt: 100,
      environment: { id: "browser", label: "Browser", kind: "browser" },
      sources: [],
      actionChannels: [],
      initialState: emptyState(10),
      timeline: [
        { id: "entry.1", sequence: 1, timestamp: 20, type: "observation", sourceId: "client", observationType: "client.state_snapshot", payload: {} } as any,
        { id: "entry.2", sequence: 2, timestamp: 30, type: "action", sourceId: "client", actionType: "click", payload: {} } as any
      ],
      notes: [],
      metadata: { name: "Checkout recording", domainId: "web" }
    });

    await expect(store.listRecordingSummaries({ limit: 10, offset: 0 })).resolves.toMatchObject({ total: 1, recordings: [{ recordingId: "recording.checkout", metadata: { summaryOnly: true, eventCount: 2, actionCount: 1 } }] });
    await expect(store.listRecordingEvents({ recordingId: "recording.checkout", afterSequence: 1, limit: 1 })).resolves.toMatchObject({ events: [{ sequence: 2, id: "entry.2" }], hasMore: false });
    await store.close();
    await pool.closeAll();
  });

  it("stores state bodies as objects and path metadata in SQL", async () => {
    const pool = openPool();
    await seedProject(pool, "project.state");
    const store = await AutomationStudioProjectRuntimeStreamStore.open({ pool, projectId: "project.state" });
    const snapshot = stateWithValues("state.checkout", 42);
    const record = await store.putStateSnapshot({ sourceKind: "recording", sourceId: "recording.checkout", sequence: 7, snapshot, metadata: { phase: "before_action" } });

    await expect(store.listStatePaths({ snapshotId: record.snapshotId, namespace: "app", path: "cart.total" })).resolves.toMatchObject([{ valueType: "number", scalarNumber: 25 }]);
    const loaded = await store.getStateSnapshot({ snapshotId: record.snapshotId, includeState: true });
    expect(loaded?.state).toMatchObject({ id: "state.checkout", namespaces: { app: { values: { "cart.total": { value: 25 } } } } });
    await store.close();
    await pool.closeAll();
  });

  // The stream at a million events, for what this case is about: tailing and
  // reconnecting by sequence. Its events are Subflow entries, which project
  // nothing: as action attempts, each append also upserted 10,000 action
  // summary rows, and that projection was three quarters of the case's time
  // (983 of 1,299 ms per append, measured) without being what it proves. The
  // projection is proved below, at a size that shows it is right.
  it("tails and reconnects runtime streams by sequence at a million events", { timeout: 60_000 }, async () => {
    const pool = openPool();
    await seedFlow(pool, "project.million", "flow.checkout");
    const store = await AutomationStudioProjectRuntimeStreamStore.open({ pool, projectId: "project.million" });
    await store.upsertRunSummary(runSummary({ runId: "run.million", actionAttemptCount: 0, updatedAt: 1 }));

    for (let batch = 0; batch < 100; batch += 1) {
      const base = batch * 10_000;
      await store.appendRuntimeEvents({ runId: "run.million", maxEvents: 10_000, events: Array.from({ length: 10_000 }, (_, index) => subflowEvent(base + index + 1)) });
    }

    const tail = await store.listRuntimeEvents({ runId: "run.million", afterSequence: 999_990, limit: 5 });
    expect(tail.events.map((item) => item.sequence)).toEqual([999_991, 999_992, 999_993, 999_994, 999_995]);
    const reconnect = await store.listRuntimeEvents({ runId: "run.million", afterSequence: tail.lastSequence, limit: 5 });
    expect(reconnect.events.map((item) => item.sequence)).toEqual([999_996, 999_997, 999_998, 999_999, 1_000_000]);
    await expect(store.listRunSummaries({ search: "million", limit: 1, offset: 0 })).resolves.toMatchObject({ runs: [{ runId: "run.million", actionAttemptCount: 0 }] });
    await store.close();
    await pool.closeAll();
  });

  // The action-summary projection, at a size that crosses everything it
  // batches by: several appended chunks, the 200-row upsert, and the 500-event
  // pages its rebuild reads the stream in.
  it("projects every appended action attempt into the run's count and action pages, and rebuilds a lost projection from the stream", async () => {
    const pool = openPool();
    await seedFlow(pool, "project.actions", "flow.checkout");
    const store = await AutomationStudioProjectRuntimeStreamStore.open({ pool, projectId: "project.actions" });
    await store.upsertRunSummary(runSummary({ runId: "run.actions", actionAttemptCount: 0, updatedAt: 1 }));
    const total = 2_500;
    for (let base = 0; base < total; base += 1_000) {
      await store.appendRuntimeEvents({ runId: "run.actions", events: Array.from({ length: Math.min(1_000, total - base) }, (_, index) => event(base + index + 1)) });
    }
    const lastPage = async () => await store.listRunActions({ runId: "run.actions", limit: 3, offset: total - 3 });
    const lastThree = { total, actions: [{ attemptId: "attempt.2498" }, { attemptId: "attempt.2499" }, { attemptId: "attempt.2500" }] };

    await expect(store.listRunSummaries({ flowId: "flow.checkout", limit: 10, offset: 0 })).resolves.toMatchObject({ runs: [{ runId: "run.actions", actionAttemptCount: total }] });
    await expect(lastPage()).resolves.toMatchObject(lastThree);

    // A projection that lost rows, and rows that lost their definition, are
    // rebuilt from the stream the next time the run's actions are read.
    const lease = await pool.acquire("project.actions");
    await lease.database.run("delete from runtime_action_summaries where run_id = ? and sequence > ?", ["run.actions", 1_200]);
    await lease.database.run("update runtime_action_summaries set definition_id = 'unknown' where run_id = ? and sequence <= ?", ["run.actions", 10]);
    await expect(lastPage()).resolves.toMatchObject(lastThree);
    await expect(lease.database.get("select count(*) as rows, sum(case when definition_id = 'unknown' then 1 else 0 end) as unknown from runtime_action_summaries where run_id = ?", ["run.actions"])).resolves.toEqual({ rows: total, unknown: 0 });
    await lease.release();
    await store.close();
    await pool.closeAll();
  });

  it("keeps each run input's key and withholds its value in the envelope a run-summary event persists", async () => {
    const pool = openPool();
    await seedFlow(pool, "project.runtime", "flow.checkout");
    const store = await AutomationStudioProjectRuntimeStreamStore.open({ pool, projectId: "project.runtime" });
    const withheldInputs = { "web.secret.password": AUTOMATION_STUDIO_WITHHELD_VALUE, retries: AUTOMATION_STUDIO_WITHHELD_VALUE };
    await store.putRunDetail({
      schemaVersion: "0.1",
      summary: runSummary({ actionAttemptCount: 0 }),
      inputs: { "web.secret.password": SUPPLIED_RUN_INPUT, retries: 3 },
      routeDecisions: [],
      subflows: [],
      actionAttempts: [],
      recoveryAttempts: [],
      interventions: [],
      adaptationIds: [],
      changeProposalIds: []
    });

    const page = await store.listRuntimeEvents({ runId: "run.checkout", afterSequence: 0, limit: 10, includePayload: true });
    expect(page.events.find((event) => event.eventKind === "run_summary")?.payload?.inputs).toEqual(withheldInputs);
    await expect(store.getRunDetail("run.checkout")).resolves.toMatchObject({ inputs: withheldInputs });
    await store.close();
    await pool.closeAll();
    expect(await filesHolding(rootDir, SUPPLIED_RUN_INPUT)).toEqual([]);
  });

  it("joins the run's dataset summaries into compact and full run detail, and writes no datasets for a run that stored none", async () => {
    const pool = openPool();
    await seedFlow(pool, "project.runtime", "flow.checkout");
    const store = await AutomationStudioProjectRuntimeStreamStore.open({ pool, projectId: "project.runtime" });
    await store.putRunDetail(emptyRunDetail("run.checkout"));
    // A detail handed to `putRunDetail` cannot plant datasets: they come from the dataset store alone.
    await store.putRunDetail({ ...emptyRunDetail("run.empty"), datasets: [datasetSummary({ runId: "run.empty", datasetId: "planted" })] });
    // Nor can a later run-summary event whose envelope carries a `datasets` key.
    await store.appendRuntimeEvents({ runId: "run.empty", events: [{ eventId: "run_summary:run.empty:planted", eventKind: "run_summary", timestampMs: 200, title: "Run summary", payload: { schemaVersion: "0.1", datasets: [{ runId: "run.empty", datasetId: "enveloped", nodeIds: ["planted"], schemaDigest: "sha256:planted", recordCount: 9, truncated: false, invalidCount: 0, updatedAt: 9 }] } }] });
    await expect(store.listRuntimeEvents({ runId: "run.empty", afterSequence: 0, limit: 10 })).resolves.toMatchObject({ events: [{ eventKind: "run_summary" }, { eventKind: "run_summary", payload: { datasets: [{ datasetId: "enveloped" }] } }] });
    const datasets = await AutomationStudioProjectRunDatasetStore.open({ pool, projectId: "project.runtime" });
    await datasets.appendBatch(datasetBatch({ datasetId: "listings", label: "Listings", nodeId: "extract", rows: [{ title: "First" }, { title: "Second" }], invalidCount: 1, now: 1_000 }));
    await datasets.appendBatch(datasetBatch({ datasetId: "prices", nodeId: "prices", rows: [{ title: "Only" }], invalidCount: 0, now: 2_000 }));

    // Most recently written first, every field named.
    const expected: AutomationStudioRunDatasetSummary[] = [
      { runId: "run.checkout", datasetId: "prices", nodeIds: ["prices"], schemaDigest: "sha256:listing-schema", recordCount: 1, truncated: false, invalidCount: 0, updatedAt: 2_000, sourceState: "legacy_unknown", sourceCaptureCount: 0 },
      { runId: "run.checkout", datasetId: "listings", label: "Listings", nodeIds: ["extract"], schemaDigest: "sha256:listing-schema", recordCount: 2, truncated: false, invalidCount: 1, updatedAt: 1_000, sourceState: "legacy_unknown", sourceCaptureCount: 0 }
    ];
    const compact = await store.getRunDetail("run.checkout", { includeCollections: false });
    expect(compact?.metadata).toMatchObject({ collectionsPaged: true });
    expect(compact?.datasets).toEqual(expected);
    const full = await store.getRunDetail("run.checkout");
    expect(full?.metadata).not.toHaveProperty("collectionsPaged");
    expect(full?.datasets).toEqual(expected);

    await expect(store.getRunDetail("run.empty", { includeCollections: false })).resolves.not.toHaveProperty("datasets");
    await expect(store.getRunDetail("run.empty")).resolves.not.toHaveProperty("datasets");
    await datasets.close();
    await store.close();
    await pool.closeAll();
  });

  it("holds a Call Flow attempt, whose definition id carries the called Flow's version", async () => {
    const pool = openPool();
    await seedFlow(pool, "project.runtime", "flow.checkout");
    const store = await AutomationStudioProjectRuntimeStreamStore.open({ pool, projectId: "project.runtime" });
    const call = { ...action("call.attempt.1", 1, 40), nodeId: "call", definitionId: "composite.flow.flow.orders.child%2Fgraph@1.0.0" };
    await store.putRunDetail({ ...emptyRunDetail("run.checkout"), summary: runSummary({ actionAttemptCount: 1 }), actionAttempts: [call] });

    await expect(store.listRunActions({ runId: "run.checkout", limit: 10, offset: 0 })).resolves.toMatchObject({ total: 1, actions: [{ attemptId: "call.attempt.1", definitionId: call.definitionId }] });
    await expect(store.getRunDetail("run.checkout")).resolves.toMatchObject({ actionAttempts: [{ definitionId: call.definitionId }] });
    await store.close();
    await pool.closeAll();
  });

  it("refuses a detail it cannot hold before writing any of it, and keeps the run's stream consistent", async () => {
    const pool = openPool();
    await seedFlow(pool, "project.runtime", "flow.checkout");
    const store = await AutomationStudioProjectRuntimeStreamStore.open({ pool, projectId: "project.runtime" });
    await store.putRunDetail({ ...emptyRunDetail("run.checkout"), summary: { ...runSummary({ actionAttemptCount: 0 }), status: "running" }, metadata: { stage: "queued" } });
    const before = await store.listRuntimeEvents({ runId: "run.checkout", afterSequence: 0, limit: 10 });

    const unholdable = { ...action("attempt with spaces", 1, 40) };
    await expect(store.putRunDetail({ ...emptyRunDetail("run.checkout"), summary: runSummary({ actionAttemptCount: 1 }), actionAttempts: [unholdable], metadata: { stage: "finished" } })).rejects.toThrow("Invalid action attempt ID.");
    await expect(store.putRunDetail({ ...emptyRunDetail("run.checkout"), summary: runSummary({ actionAttemptCount: 1 }), actionAttempts: [{ ...action("attempt.1", 1, 40), definitionId: "  " }] })).rejects.toThrow("Invalid action definition ID.");

    await expect(store.listRuntimeEvents({ runId: "run.checkout", afterSequence: 0, limit: 10 })).resolves.toEqual(before);
    await expect(store.getRunSummary("run.checkout")).resolves.toMatchObject({ status: "running", actionAttemptCount: 0, metadata: { lastEventSequence: before.lastSequence } });
    await expect(store.getRunDetail("run.checkout")).resolves.toMatchObject({ metadata: { stage: "queued" } });
    await store.putRunDetail({ ...emptyRunDetail("run.checkout"), summary: runSummary({ actionAttemptCount: 1 }), actionAttempts: [action("attempt.1", 1, 40)], metadata: { stage: "finished" } });
    const after = await store.listRuntimeEvents({ runId: "run.checkout", afterSequence: 0, limit: 10 });
    expect(after.events.map((item) => item.sequence)).toEqual(after.events.map((_, index) => index + 1));
    await expect(store.getRunDetail("run.checkout")).resolves.toMatchObject({ summary: { status: "succeeded" }, actionAttempts: [{ attemptId: "attempt.1" }], metadata: { stage: "finished" } });
    await store.close();
    await pool.closeAll();
  });
});

// Obviously synthetic: the assertion is that this string is absent from every
// byte the store wrote, so a realistic credential would itself be the leak.
const SUPPLIED_RUN_INPUT = "synthetic-run-input-that-must-never-be-persisted";

// A called part's attempts reach the stored runtime events and the detail read
// back from them (t406): each with its frame path, entry and lifecycle record,
// the call's `subflowTarget` on the call's own event, and the run's step count
// not counting the call twice.
describe("AutomationStudioProjectRuntimeStreamStore with called parts", () => {
  beforeEach(async () => {
    rootDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-automation-studio-runtime-stream-frames-test-"));
  });

  afterEach(async () => {
    await Promise.all([...pools].map((pool) => pool.closeAll()));
    pools.clear();
    await rm(rootDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  });

  it("stores and reads back every frame's attempts in run order", async () => {
    const pool = openPool();
    await seedFlow(pool, "project.frames", "flow.frames");
    const store = await AutomationStudioProjectRuntimeStreamStore.open({ pool, projectId: "project.frames" });
    await store.putRunDetail(projected());

    const events = await store.listRuntimeEvents({ runId: "run.frames", limit: 100 });
    const actions = events.events.filter((event) => event.eventKind === "action_attempt");
    expect(actions.map((event) => event.entityId)).toEqual([
      "open.attempt.1",
      "call.attempt.1",
      "call.attempt.1:type.attempt.1",
      "call.attempt.1:inner.attempt.1",
      "call.attempt.1:inner.attempt.1:type.attempt.1",
      "done.attempt.1"
    ]);
    expect(actions[1]?.payload).toMatchObject({ subflowTarget: { subflowId: "part.search", graphFlowId: "flow.frames.sub.search", graphRevision: 2 } });
    expect(actions[2]?.payload).toMatchObject({ parentAttemptId: "call.attempt.1", framePath: ["invocation-1", "invocation-2"], entry: { kind: "entry", id: "entry.search" } });
    expect(actions[4]?.payload).toMatchObject({ framePath: ["invocation-1", "invocation-2", "invocation-3"], lifecycle: { handlerId: "handler.consent", event: "before" } });

    const detail = await store.getRunDetail("run.frames");
    expect(detail?.actionAttempts?.map((row) => [row.attemptId, row.parentAttemptId])).toEqual([
      ["open.attempt.1", undefined],
      ["call.attempt.1", undefined],
      ["call.attempt.1:type.attempt.1", "call.attempt.1"],
      ["call.attempt.1:inner.attempt.1", "call.attempt.1"],
      ["call.attempt.1:inner.attempt.1:type.attempt.1", "call.attempt.1:inner.attempt.1"],
      ["done.attempt.1", undefined]
    ]);

    // Six records, two of them containers: four steps on the run, six rows on its action pages.
    await expect(store.getRunSummary("run.frames")).resolves.toMatchObject({ actionAttemptCount: 4 });
    const page = await store.listRunActions({ runId: "run.frames", limit: 50 });
    expect(page.total).toBe(6);
    expect(page.actions.map((row) => row.attemptId)).toEqual(actions.map((event) => event.entityId));
    await expect(store.getRunActionDetail({ runId: "run.frames", attemptId: "call.attempt.1:inner.attempt.1:type.attempt.1" })).resolves.toMatchObject({ nodeId: "type", parentAttemptId: "call.attempt.1:inner.attempt.1" });
    await store.close();
  });

  // t410: a page's rows say where each ran, so a run log can place a part's steps under their call.
  it("carries each paged row's frame, call and lifecycle fields", async () => {
    const pool = openPool();
    await seedFlow(pool, "project.frames", "flow.frames");
    const store = await AutomationStudioProjectRuntimeStreamStore.open({ pool, projectId: "project.frames" });
    await store.putRunDetail(projected());

    const first = await store.listRunActions({ runId: "run.frames", limit: 3 });
    const rest = await store.listRunActions({ runId: "run.frames", limit: 3, cursor: first.nextCursor });
    const rows = [...first.actions, ...rest.actions];
    expect(rows.map((row) => row.parentAttemptId)).toEqual([undefined, undefined, "call.attempt.1", "call.attempt.1", "call.attempt.1:inner.attempt.1", undefined]);
    expect(rows[0]).not.toHaveProperty("subflowTarget");
    expect(rows[1]).toMatchObject({ subflowTarget: { subflowId: "part.search", graphFlowId: "flow.frames.sub.search", graphRevision: 2 }, metadata: { summaryOnly: true } });
    expect(rows[2]).toMatchObject({ framePath: ["invocation-1", "invocation-2"], entry: { kind: "entry", id: "entry.search" } });
    expect(rows[4]).toMatchObject({ framePath: ["invocation-1", "invocation-2", "invocation-3"], lifecycle: { handlerId: "handler.consent", event: "before" } });
    await store.close();
  });
});

async function filesHolding(root: string, literal: string): Promise<string[]> {
  const needles = [Buffer.from(literal, "utf8"), Buffer.from(literal, "utf16le")];
  const holding: string[] = [];
  for (const file of await filesUnder(root)) {
    const bytes = await readFile(file);
    if (needles.some((needle) => bytes.includes(needle))) holding.push(path.relative(root, file));
  }
  return holding;
}

async function filesUnder(directory: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await filesUnder(entryPath));
    else if (entry.isFile()) files.push(entryPath);
  }
  return files;
}

async function seedProject(pool: AutomationStudioProjectDatabasePool, projectId: string): Promise<void> {
  const admin = await AutomationStudioProjectAdministration.open({ pool, projectId });
  await admin.close();
}

/** A run of `flowId` last updated at `updatedAt`. */
function runOf(flowId: string, runId: string, updatedAt: number): any {
  return { ...runSummary({ runId, actionAttemptCount: 0, updatedAt }), flowId };
}

async function seedFlow(pool: AutomationStudioProjectDatabasePool, projectId: string, flowId: string): Promise<void> {
  const admin = await AutomationStudioProjectAdministration.open({ pool, projectId });
  const lease = await pool.acquire(projectId);
  await lease.database.run("insert into flows (flow_id, name, scope_kind, visibility, origin, source_mode, status, created_at_ms, updated_at_ms) values (?, 'Flow', 'project', 'project', 'user', 'visual', 'draft', 1, 1)", [flowId]);
  await lease.release();
  await admin.close();
}

function runSummary(input: { runId?: string; actionAttemptCount: number; updatedAt?: number }): any {
  return { schemaVersion: "0.1", runId: input.runId ?? "run.checkout", flowId: "flow.checkout", projectId: "project.runtime", status: "succeeded", startedAt: 10, finishedAt: 100, updatedAt: input.updatedAt ?? 100, routeDecisionCount: 1, subflowEntryCount: 1, actionAttemptCount: input.actionAttemptCount, interventionCount: 0, adaptationCount: 0 };
}

function action(attemptId: string, order: number, startedAt: number): any {
  return { attemptId, nodeId: `node.${order}`, definitionId: "action.click", order, status: "succeeded", startedAt, finishedAt: startedAt + 5, durationMs: 5 };
}

const LISTING_SCHEMA: AutomationStudioRecordSchema = { schemaVersion: "0.1", fields: [{ id: "title", label: "Title", valueType: "string", required: true }] };

function emptyRunDetail(runId: string): AutomationStudioFlowRunDetail {
  return { schemaVersion: "0.1", summary: runSummary({ runId, actionAttemptCount: 0 }), routeDecisions: [], subflows: [], actionAttempts: [], recoveryAttempts: [], interventions: [], adaptationIds: [], changeProposalIds: [] };
}

function datasetSummary(input: { runId: string; datasetId: string }): AutomationStudioRunDatasetSummary {
  return { runId: input.runId, datasetId: input.datasetId, nodeIds: ["planted"], schemaDigest: "sha256:planted", recordCount: 9, truncated: false, invalidCount: 0, updatedAt: 9 };
}

function datasetBatch(input: { datasetId: string; nodeId: string; label?: string; rows: Array<{ title: string }>; invalidCount: number; now: number }): AutomationStudioRunDatasetBatch {
  const attemptId = `${input.nodeId}.attempt.1`;
  // `batchKey` is being added to the store's batch type in a concurrent amendment;
  // the assertion keeps this literal valid on either side of that change.
  return { runId: "run.checkout", datasetId: input.datasetId, ...(input.label ? { label: input.label } : {}), nodeId: input.nodeId, attemptId, batchKey: attemptId, schema: LISTING_SCHEMA, schemaDigest: "sha256:listing-schema", writeMode: "append", rows: input.rows, invalidCount: input.invalidCount, truncated: false, now: input.now } as AutomationStudioRunDatasetBatch;
}

function subflowEvent(index: number): Omit<AutomationStudioRuntimeStreamEvent, "sequence"> {
  return { eventId: `event.${index}`, eventKind: "subflow_execution", timestampMs: index, title: `Subflow ${index}`, status: "succeeded", entityId: `entry.${index}`, payload: { entryId: `entry.${index}`, subflowId: "subflow.checkout", enteredAt: index, status: "succeeded" } };
}

function event(index: number): Omit<AutomationStudioRuntimeStreamEvent, "sequence"> {
  return { eventId: `event.${index}`, eventKind: "action_attempt", timestampMs: index, title: `Node ${index}`, status: "succeeded", entityId: `attempt.${index}`, payload: action(`attempt.${index}`, index, index) };
}

function emptyState(timestamp: number): StateSnapshot {
  return { timestamp, namespaces: {} };
}

function stateWithValues(id: string, timestamp: number): StateSnapshot {
  return {
    id,
    timestamp,
    namespaces: {
      app: {
        schemaId: "app.state",
        schemaVersion: "1",
        values: {
          "cart.total": { type: "number", value: 25, observedAt: timestamp },
          "checkout.ready": { type: "boolean", value: true, observedAt: timestamp }
        }
      }
    }
  };
}

function projected(): AutomationStudioFlowRunDetail {
  const ROOT = ["invocation-1"];
  const PART = ["invocation-1", "invocation-2"];
  const INNER = ["invocation-1", "invocation-2", "invocation-3"];
  const inner = [traced("type.attempt.1", { framePath: INNER, startedAt: 31, lifecycle: { event: "before", handlerId: "handler.consent", occurrence: "occ.1", conditionEvidence: [], disposition: { kind: "resume" }, completionCheck: "true" } })];
  const part = [
    traced("type.attempt.1", { framePath: PART, startedAt: 21, entry: { kind: "entry", id: "entry.search", evidence: [] } }),
    traced("inner.attempt.1", { framePath: PART, startedAt: 30, subflowTarget: { subflowId: "part.filter", graphFlowId: "flow.frames.sub.filter", graphRevision: null }, childTrace: trace(inner) })
  ];
  const session: AutomationStudioRuntimeSession = {
    schemaVersion: "0.1",
    runId: "run.frames",
    projectId: "project.frames",
    targetKind: "flow",
    targetId: "flow.frames",
    flowId: "flow.frames",
    status: "succeeded",
    queuedAt: 1,
    startedAt: 5,
    finishedAt: 90,
    flow: {} as AutomationStudioFlowDocument,
    trace: trace([
      traced("open.attempt.1", { framePath: ROOT, startedAt: 10 }),
      traced("call.attempt.1", { framePath: ROOT, startedAt: 20, subflowTarget: { subflowId: "part.search", graphFlowId: "flow.frames.sub.search", graphRevision: 2 }, childTrace: trace(part) }),
      traced("done.attempt.1", { framePath: ROOT, startedAt: 70 })
    ])
  };
  const detail = runtimeSessionToFlowRunDetail(session, "project.frames");
  // As the run detail writer saves it (`runtime/service/summaries/run-detail-writer.ts`).
  return { ...detail, summary: flowRunSummaryWithInterventionSummaries(detail) };
}

function traced(attemptId: string, fields: Record<string, unknown>): AutomationStudioNodeAttemptTrace {
  const startedAt = typeof fields.startedAt === "number" ? fields.startedAt : 10;
  return { attemptId, nodeId: attemptId.split(".attempt.")[0]!, definitionId: "builtin.policy.action", startedAt, finishedAt: startedAt + 2, status: "succeeded", inputs: {}, outputs: {}, effects: [], ...fields } as unknown as AutomationStudioNodeAttemptTrace;
}

function trace(attempts: AutomationStudioNodeAttemptTrace[]): NonNullable<AutomationStudioNodeAttemptTrace["childTrace"]> {
  return { status: "succeeded", startedAt: 5, finishedAt: 90, attempts, values: {}, effects: [] };
}
