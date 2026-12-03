// @fluxiq-test-group real-sql
// What a run leaves in the service's stores (sessions, summaries, run detail, events), through the real service. Runs are FluxNode runs
// on the lending library (`../../../service/fluxnode/tests/harness/fluxnode-harness.ts`): a FluxNode run replays only the Flow its own
// attempt saved, so what the removed `runRuntimeSession` rows ran on a hand-built graph is asserted where that graph is run, not here.
// Where this differs from the removed file:
// - an idempotency key returning the same run: `../../../service/fluxnode/tests/idempotency.test.ts`;
// - a second active adaptive run in one project refused: `../../../service/runtime-session/tests/admission.test.ts` (the adaptive cases); no
//   FluxNode run is adaptive;
// - host state refs on an action attempt (`stateRefs`, `hostCapabilities`): `../../executor.test.ts:90`, the engine path that captures them; the
//   lending library's host has no state capture to bind, and the summaries never carrying them is asserted below on a real run's page;
// - a failed press recorded as an action comparison with its `adaptiveFailure` class, and the recovery ladder's selected path, on the run's
//   detail: the conversion from a run's session to its detail is `../../../service/summaries/tests/conversions.test.ts` (lines 91, 101, 265).
//   Tried on a real FluxNode replay whose press was made to fail, no stored detail of any session of the run carried an action attempt, so the
//   wiring from a FluxNode run's trace to `actionAttempts` is not asserted here and is listed as an open question in the report (t1130 p2);
// - a stop's reason kept on the session as `cancellation.reason`: a FluxNode's Stop leaves the session `cancelled` with `explorationAttempt.end:
//   "cancelled"` and no reason (it is on the run's result), so only the ended session and its detail are asserted;
// - the Router choosing a Subflow by a rule on the run's inputs and recording the decision on the run's detail: a FluxNode's Flow has the
//   one Subflow its attempt made and no rule, so no rule can be chosen; the recording of a decision and a Subflow entry is
//   `../../../service/summaries/tests/conversions.test.ts`.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAutomationStudioFlowExpansionFixture } from "../../../../../flows/authoring/model/index.ts";
import { AutomationStudioService } from "../../../service.ts";
import { complete } from "../../../service/answer-first/tests/fake-library.ts";
import { fluxNodeHarness } from "../../../service/fluxnode/tests/harness/fluxnode-harness.ts";
import { findLoans, findLoansSpec } from "../../../service/fluxnode/tests/library-lane.ts";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const spec = () => findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off" } });
const processing = { process: { columns: ["title", "due"] } };

describe("what a FluxNode run leaves in the project's folders", () => {
  it("stores Flows and runtime sessions in project folders, and a service opened again reads them", async () => {
    const h = await fluxNodeHarness(cleanups);
    const { result } = await h.learned();
    const projectId = result.projectId!;
    const [session] = await h.sessionsOf(projectId);
    expect(session).toMatchObject({ status: "succeeded" });

    const reloaded = new AutomationStudioService({ dataDir: h.dataDir });
    cleanups.push(async () => await reloaded.close());
    const flows = await reloaded.listFlows(projectId);
    const runs = await reloaded.listRuntimeSessions(projectId);
    expect(flows.map((entry) => entry.flow.flowId)).toContain(session!.flowId);
    await expect(reloaded.getFlow(projectId, session!.flowId!)).resolves.toMatchObject({ flowId: session!.flowId });
    expect(runs.find((run) => run.runId === session!.runId)).toMatchObject({ status: "succeeded" });

    const projectRoot = path.join(h.dataDir, "programs", "automation-studio", "projects", projectId);
    await expect(readFile(path.join(projectRoot, "flows", session!.flowId!, "flow.json"), "utf8")).resolves.toContain("\"flowId\"");
    await expect(readFile(path.join(projectRoot, "runtime", "indexes", "sessions.json"), "utf8")).resolves.toContain(session!.runId);
  });

  it("pages runtime run summaries from the runtime SQL index without loading traces", async () => {
    const h = await fluxNodeHarness(cleanups);
    await h.learned();
    for (const title of ["Birds", "Clock"]) {
      await new Promise((resolve) => setTimeout(resolve, 2));
      const run = await h.start({ spec: spec(), inputs: { title } }, { taskProcessing: processing, script: [findLoans(title), complete("Found the loans.")] });
      expect((await run.end).result.status).toBe("achieved");
    }
    const projectId = await h.projectIdOf();

    const everything = await h.service.listRuntimeSessionSummaries(projectId, { limit: 100, offset: 0 });
    expect(everything.total).toBeGreaterThanOrEqual(3);
    const page = await h.service.listRuntimeSessionSummaries(projectId, { limit: 2, offset: 1 });

    expect(page).toMatchObject({ total: everything.total, limit: 2, offset: 1 });
    expect(page.runs).toHaveLength(2);
    expect(page.runs.map((run) => run.runId)).toEqual(everything.runs.slice(1, 3).map((run) => run.runId));
    expect(page.runs[0]).not.toHaveProperty("trace");
    const newestFirst = everything.runs.map((run) => run.queuedAt ?? 0);
    expect(newestFirst).toEqual([...newestFirst].sort((left, right) => right - left));
  });

  it("keeps a stopped run's session and canonical typed detail after the legacy detail file is missing", async () => {
    const h = await fluxNodeHarness(cleanups);
    const held = await h.hold();
    const session = await held.session();
    await held.stop("Operator stopped the run.");
    held.release();
    await held.end;

    const cancelled = await h.service.getRuntimeSession(held.projectId, session.runId);
    expect(cancelled?.status).toBe("cancelled");
    const projectRoot = path.join(h.dataDir, "programs", "automation-studio", "projects", held.projectId);
    await rm(path.join(projectRoot, "runtime", "runs", session.runId, "run.json"), { force: true });
    const recovered = await h.detailOf(held.projectId, session.runId);
    expect(recovered?.summary, `the recovered detail: ${JSON.stringify(recovered)?.slice(0, 600)}`).toMatchObject({ runId: session.runId, status: "cancelled" });
    expect(recovered?.metadata).toMatchObject({ compatibilitySource: "runtime-session" });
  });

  it("pages a Flow's run summaries without the runs' action attempts or host state refs", async () => {
    const h = await fluxNodeHarness(cleanups);
    const { result } = await h.learned();
    const projectId = result.projectId!;
    const [session] = await h.sessionsOf(projectId);

    const page = await h.service.listFlowRunSummaries({ projectId, flowId: session!.flowId!, limit: 10, offset: 0 });

    expect(page.runs.length).toBeGreaterThan(0);
    for (const summary of page.runs) {
      expect(summary).not.toHaveProperty("actionAttempts");
      expect(JSON.stringify(summary)).not.toContain("state://");
    }
  });
});

describe("a run's events and actions, read in pages", () => {
  const services = new Set<AutomationStudioService>();
  let tempRoot = "";
  afterEach(async () => {
    await Promise.all([...services].map((service) => service.close()));
    services.clear();
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  });

  async function openService(): Promise<AutomationStudioService> {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), "fluxiq-automation-studio-service-"));
    const service = new AutomationStudioService({ dataDir: tempRoot, seedFixture: false });
    services.add(service);
    return service;
  }

  it("returns opaque run-event cursors and rejects cross-run reuse", async () => {
    const service = await openService();
    const project = await service.createProject({ name: "Runtime event cursors" });
    const flow = await service.createFlow({ projectId: project.id, flowId: "flow.runtime-event-cursors", name: "Runtime event cursors" });
    const fixture = createAutomationStudioFlowExpansionFixture(2);
    await service.saveFlowRunDetail({
      ...fixture.runDetail,
      summary: { ...fixture.runSummary, projectId: project.id, flowId: flow.flowId, runId: "run.cursor", actionAttemptCount: 2 },
      actionAttempts: [
        { attemptId: "attempt.cursor.1", nodeId: "node.cursor.1", definitionId: "action.click", order: 1, status: "succeeded", route: "success", startedAt: 10, finishedAt: 11 },
        { attemptId: "attempt.cursor.2", nodeId: "node.cursor.2", definitionId: "action.type", order: 2, status: "succeeded", route: "success", startedAt: 12, finishedAt: 13 }
      ]
    });

    const first = await service.listFlowRunEvents({ projectId: project.id, runId: "run.cursor", limit: 1 });
    expect(first).toMatchObject({ events: [{ sequence: 1 }], hasMore: true, lastSequence: 1 });
    expect(first.nextCursor).toEqual(expect.any(String));
    expect(first.nextCursor).not.toBe("1");
    const second = await service.listFlowRunEvents({ projectId: project.id, runId: "run.cursor", cursor: first.nextCursor, limit: 1 });
    expect(second.events[0]?.sequence).toBe(2);
    await expect(service.listFlowRunEvents({ projectId: project.id, runId: "run.other", cursor: first.nextCursor, limit: 1 })).rejects.toThrow(/does not match/);
  });

  it("streams a bounded deep page from a persisted 10,000-action run", async () => {
    const service = await openService();
    const project = await service.createProject({ name: "Ten Thousand Actions" });
    const flow = await service.createFlow({ projectId: project.id, flowId: "flow.ten-thousand-actions", name: "Ten Thousand Actions Flow" });
    const fixture = createAutomationStudioFlowExpansionFixture(75_000);
    const actions = Array.from({ length: 10_000 }, (_, index) => ({
      ...(fixture.runDetail.actionAttempts ?? [])[0]!,
      attemptId: `attempt.large.${String(index).padStart(5, "0")}`,
      order: index,
      nodeId: `node.${index % 25}`,
      inputs: { index },
      outputs: { next: index + 1 }
    }));
    await service.saveFlowRunDetail({
      ...fixture.runDetail,
      summary: { ...fixture.runSummary, projectId: project.id, flowId: flow.flowId, runId: "run.large.10000", actionAttemptCount: actions.length, updatedAt: 75_000 },
      routeDecisions: [],
      subflows: [],
      recoveryAttempts: [],
      interventions: [],
      adaptationIds: [],
      changeProposalIds: [],
      actionAttempts: actions
    });

    const startedAt = performance.now();
    const page = await service.listFlowRunActions({ projectId: project.id, runId: "run.large.10000", limit: 50, offset: 9_950 });
    const elapsedMs = performance.now() - startedAt;

    expect(page).toMatchObject({ total: 10_000, limit: 50, offset: 9_950 });
    expect(page.actions).toHaveLength(50);
    expect(page.actions[0]).toMatchObject({ attemptId: "attempt.large.09950", order: 9_950 });
    expect(page.actions[49]).toMatchObject({ attemptId: "attempt.large.09999", order: 9_999 });
    expect(JSON.stringify(page).length).toBeLessThan(100_000);
    expect(elapsedMs).toBeLessThan(1_500);
  });
});
