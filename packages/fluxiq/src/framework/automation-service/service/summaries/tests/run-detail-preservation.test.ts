// @fluxiq-test-group real-sql
// A completed run's detail carries what the run's own annotation added on top of the bare session projection: its token usage, its
// interventions, its adaptations and its metadata. Live, an annotation once vanished from two runs after an apply, two replays and
// two restarts, because a run listing that matched no typed run re-saved every run in the project from its raw session. These
// tests hold the whole sequence, and the unreadable-index path, to "nothing is lost".
//
// The run is a saved Flow's replay inside a FluxNode run (`../../fluxnode/tests/harness/fluxnode-harness.ts`). The old case annotated a run
// by a runtime-patch repair (`llmGate`, `recoveryTrace`, `runtimePatchAttempts`) and then approved and applied an
// `edit_action_target` adaptation to it; that repair and apply path went with the removed legacy modes (t1114 phase B), so those
// keys are not asserted: what is held is that whatever the run's detail carries is the same after every later read, listing,
// restart and session-derived re-save.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import type { AutomationStudioFlowRunActionAttemptRecord, AutomationStudioFlowRunDetail } from "../../../../../flows/authoring/model/index.ts";
import { fluxNodeHarness } from "../../fluxnode/tests/harness/fluxnode-harness.ts";
import { runtimeSessionToFlowRunDetail } from "../index.ts";

// Heavy service test: under full-suite load it ran past the 15 s default (t289).
vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

type Annotation = {
  metadata: JsonObject;
  tokenUsage: AutomationStudioFlowRunDetail["summary"]["tokenUsage"];
  interventionCount: number;
  interventionIds: string[];
  adaptationIds: string[];
  changeProposalIds: string[];
};

// What the typed store's own reads add to the metadata describes the read, not the run (`summaries/run/detail-merge.ts`,
// `STORE_DERIVED_METADATA_KEYS`), so a save's own answer, which no read has made yet, does not carry it.
const READ_ONLY_KEYS = ["eventStream", "collectionsPaged"];

function annotationOf(detail: AutomationStudioFlowRunDetail | null): Annotation {
  expect(detail).not.toBeNull();
  return {
    metadata: Object.fromEntries(Object.entries(detail!.metadata ?? {}).filter(([key]) => !READ_ONLY_KEYS.includes(key))),
    tokenUsage: detail!.summary.tokenUsage,
    interventionCount: detail!.summary.interventionCount,
    interventionIds: detail!.interventions.map((intervention) => intervention.interventionId).sort(),
    adaptationIds: detail!.adaptationIds,
    changeProposalIds: detail!.changeProposalIds
  };
}

const expectAnnotated = (detail: AutomationStudioFlowRunDetail | null, expected: Annotation): void => {
  expect(annotationOf(detail)).toEqual(expected);
};

/** A FluxNode that explored once and a replay of its saved Flow: the replay's run of the Flow is the run whose detail is read. */
async function completedRun() {
  const h = await fluxNodeHarness(cleanups);
  await h.learned();
  const exploredIds = new Set((await h.sessionsOf(await h.projectIdOf())).map((session) => session.runId));
  const replay = await (await h.start({ name: "library.find-loans", inputs: { title: "Clock" } })).end;
  expect(replay.result).toMatchObject({ status: "achieved", path: "replayed" });
  const projectId = replay.result.projectId!;
  // The replay's own session: the one that did not exist before it.
  const flowRun = (await h.sessionsOf(projectId)).filter((session) => session.status === "succeeded" && !exploredIds.has(session.runId)).at(-1);
  if (!flowRun) throw new Error("the replay left no run of the Flow");
  const annotation = annotationOf(await h.service.getFlowRunDetail(projectId, flowRun.runId));
  return { h, projectId, flowId: flowRun.flowId, runId: flowRun.runId, annotation };
}

const projectRoot = (dataDir: string, projectId: string): string => path.join(dataDir, "programs", "automation-studio", "projects", projectId);

describe("run detail preservation", () => {
  it("keeps a completed run's annotation through restarts and every session-derived re-save", async () => {
    const { h, projectId, flowId, runId, annotation } = await completedRun();
    await h.restartCore();
    expectAnnotated(await h.service.getFlowRunDetail(projectId, runId), annotation);

    // The Lab lists a prepared Flow's runs before that Flow has any; no typed run matches, which used to re-save every run from its raw session.
    const notYetRun = await h.service.createFlow({ projectId, flowId: "flow.not-yet-run", name: "Not yet run" });
    await expect(h.service.listFlowRunSummaries({ projectId, flowId: notYetRun.flowId, limit: 25, offset: 0 })).resolves.toMatchObject({ runs: [], total: 0 });
    await expect(h.service.listFlowRunSummaries({ projectId, status: "cancelled" })).resolves.toMatchObject({ runs: [], total: 0 });
    expectAnnotated(await h.service.getFlowRunDetail(projectId, runId), annotation);

    // A page past the end of a live run with no actions reaches the summary index rebuild directly.
    const held = await h.hold("Birds", {}, { name: "library.find-loans-beside" });
    try {
      const live = await held.session();
      await expect(h.service.listFlowRunActions({ projectId: held.projectId, runId: live.runId, limit: 10, offset: 5 })).resolves.toMatchObject({ actions: [] });
    } finally { await held.cancel(); }
    expectAnnotated(await h.service.getFlowRunDetail(projectId, runId), annotation);

    // Any caller that re-saves the bare session projection must not strip the annotation either.
    const session = await h.service.getRuntimeSession(projectId, runId);
    expectAnnotated(await h.service.saveFlowRunDetail(runtimeSessionToFlowRunDetail(session!, projectId)), annotation);

    await h.restartCore();
    expectAnnotated(await h.service.getFlowRunDetail(projectId, runId), annotation);
    // The compact read the web uses takes the same envelope and summary.
    const compact = await h.service.getFlowRunDetail(projectId, runId, { includeCollections: false });
    const full = await h.service.getFlowRunDetail(projectId, runId);
    expect(compact?.summary.tokenUsage).toEqual(full?.summary.tokenUsage);
    expect(compact?.summary.interventionCount).toBe(annotation.interventionCount);
    expect(compact?.adaptationIds).toEqual(annotation.adaptationIds);
    const listed = await h.service.listFlowRunSummaries({ projectId, flowId, limit: 25, offset: 0 });
    const listedRun = listed.runs.find((run) => run.runId === runId);
    expect(listedRun?.tokenUsage).toEqual(full?.summary.tokenUsage);
    expect(listedRun?.interventionCount).toBe(annotation.interventionCount);
  });

  it("refuses to rebuild run details when the run index is present but unreadable", async () => {
    const { h, projectId, runId, annotation } = await completedRun();
    const held = await h.hold("Birds", {}, { name: "library.find-loans-beside" });
    try {
      const live = await held.session();
      const indexFile = path.join(projectRoot(h.dataDir, projectId), "indexes", "runs.json");
      await mkdir(path.dirname(indexFile), { recursive: true });
      await writeFile(indexFile, "{ this is not json", "utf8");
      await expect(h.service.listFlowRunActions({ projectId: held.projectId, runId: live.runId, limit: 10, offset: 5 })).rejects.toThrow(/Program state is malformed/);
    } finally { await held.cancel(); }
    expectAnnotated(await h.service.getFlowRunDetail(projectId, runId), annotation);
  });

  it("fails configured typed-store refusals on both existing runs and first writes", async () => {
    const h = await fluxNodeHarness(cleanups);
    const { service } = h;
    const project = await service.createProject({ name: "Refused saves" });
    const flow = await service.createFlow({ projectId: project.id, flowId: "flow.refused-saves", name: "Refused saves" });
    const saved = (runId: string, actionAttempts: AutomationStudioFlowRunActionAttemptRecord[], metadata: JsonObject): AutomationStudioFlowRunDetail => ({
      schemaVersion: "0.1",
      summary: { schemaVersion: "0.1", runId, flowId: flow.flowId, projectId: project.id, status: "succeeded", startedAt: 10, finishedAt: 20, updatedAt: 20, routeDecisionCount: 0, subflowEntryCount: 0, actionAttemptCount: actionAttempts.length, interventionCount: 0, adaptationCount: 0 },
      routeDecisions: [], subflows: [], actionAttempts, interventions: [], adaptationIds: [], changeProposalIds: [], metadata
    });
    // The typed store's keys cannot hold this attempt id.
    const refused = { attemptId: "attempt with spaces", nodeId: "start", definitionId: "builtin.control.start", order: 1, status: "succeeded", startedAt: 10 } as AutomationStudioFlowRunActionAttemptRecord;

    await service.saveFlowRunDetail(saved("run.held", [], { llmGate: { invoked: true } }));
    // Written to the legacy detail instead, this save would sit behind the typed detail that every read returns first, and never be seen.
    await expect(service.saveFlowRunDetail(saved("run.held", [refused], {}))).rejects.toThrow("Invalid action attempt ID.");
    await expect(service.getFlowRunDetail(project.id, "run.held")).resolves.toMatchObject({ summary: { actionAttemptCount: 0 }, metadata: { llmGate: { invoked: true } } });
    await expect(readFile(path.join(projectRoot(h.dataDir, project.id), "runtime", "runs", "run.held", "run.json"), "utf8")).rejects.toThrow(/ENOENT/);

    // A first-write refusal also reaches the caller; no legacy detail can hide the missing SQL parent.
    await expect(service.saveFlowRunDetail(saved("run.never-held", [refused], { llmGate: { invoked: false } }))).rejects.toThrow("Invalid action attempt ID.");
    await expect(readFile(path.join(projectRoot(h.dataDir, project.id), "runtime", "runs", "run.never-held", "run.json"), "utf8")).rejects.toThrow(/ENOENT/);
    // A corrected write succeeds without reviving the refused action from a hidden legacy copy.
    await service.saveFlowRunDetail(saved("run.never-held", [], { llmGate: { invoked: false } }));
    await expect(service.getFlowRunDetail(project.id, "run.never-held")).resolves.toMatchObject({ actionAttempts: [], metadata: { llmGate: { invoked: false } } });
  });
});
