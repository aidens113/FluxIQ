// @fluxiq-test-group real-sql
// The three reads and writes a client needs to move fully onto FluxNode runs (t1114 B13), on the real service with a
// scripted model and the lending library (`./library-lane.ts`): a run's evidence (what its attempt did, read from what
// Core keeps), importing an exported Flow so the next run replays it with no model call, and binding a run to an
// existing Flow of its home project, which runs as itself. No live model, no browser, no money.
import { fluxNodeRunEvidenceSchema, fluxNodeSpecSchema, type FluxNodeFlowExport, type FluxNodeRunRequest } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { complete } from "../../answer-first/tests/fake-library.ts";
import { FIND_LOANS, findLoans, findLoansSpec, fluxNodeLane, OWNER, person } from "./library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const ANA = person("user.ana");
const BO = person("user.bo");
const BY_TITLE = { process: { where: [{ field: "title", contains: { $input: "title", test: "Atlas" } }], columns: ["title", "due"] } };
const unchecked = (over = {}) => findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off" }, ...over });
const learnAtlas = { taskProcessing: BY_TITLE, script: [findLoans({ $input: "title" }), complete("Found the loans.")] };

describe("a run's evidence", () => {
  it("says what an exploring run and its replay did, from the attempt's record, session and datasets, to the person whose run it is", async () => {
    const lane = await fluxNodeLane(cleanups);
    const explored = await lane.run({ spec: unchecked(), inputs: { title: "Atlas" } }, { caller: ANA, ...learnAtlas });
    expect(explored.result).toMatchObject({ status: "achieved", path: "explored" });

    // Evidence is a read: its rows come from the page reader, and no export runs, so no `exported` audit event is written.
    const exports = [vi.spyOn(lane.service.runDatasets, "exportRunDataset"), vi.spyOn(lane.service.runDatasets, "streamRunDataset")];
    const pages = vi.spyOn(lane.service.runDatasets, "getRunDatasetPage");
    const read = await lane.fluxNodes.evidence(ANA, explored.result.runId);
    if (!read.ok) throw new Error(JSON.stringify(read.refusal));
    expect(exports.map((spy) => spy.mock.calls.length)).toEqual([0, 0]);
    expect(pages).toHaveBeenCalled();
    expect(fluxNodeRunEvidenceSchema.safeParse(read.value).success).toBe(true);
    expect(read.value).toMatchObject({ runId: explored.result.runId, state: "achieved", result: { status: "achieved" }, projectId: explored.result.projectId, gaps: [] });
    expect(read.value.events.map((event) => event.type)).toEqual(explored.events.map((event) => event.type));
    const [attempt] = read.value.attempts;
    expect(read.value.attempts).toHaveLength(1);
    expect(attempt).toMatchObject({ attemptId: explored.result.attemptId, route: "explore", path: "explored", status: "achieved", spend: { calls: explored.result.cost.calls } });
    expect(attempt!.steps.map((step) => step.actionId)).toContain(FIND_LOANS);
    const exploredRows = JSON.stringify(attempt!.datasets.flatMap((dataset) => dataset.rows));
    expect(exploredRows).toContain("Atlas of Rivers");
    expect(exploredRows).not.toContain("Clockmaking");
    expect(attempt!.datasets.every((dataset) => dataset.rows.length === dataset.recordCount)).toBe(true);

    // Another person, though signed in, reaches nothing of it.
    expect(await lane.fluxNodes.evidence(BO, explored.result.runId)).toMatchObject({ ok: false, refusal: { code: "unknown_run" } });
    expect(await lane.fluxNodes.evidence(ANA, "fnr-nothing")).toMatchObject({ ok: false, refusal: { code: "unknown_run" } });

    const replayed = await lane.run({ name: "library.find-loans", inputs: { title: "Clock" } }, { caller: ANA });
    expect(replayed.result).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0 } });
    const again = await lane.fluxNodes.evidence(ANA, replayed.result.runId);
    if (!again.ok) throw new Error(JSON.stringify(again.refusal));
    expect(fluxNodeRunEvidenceSchema.safeParse(again.value).success).toBe(true);
    const [replay] = again.value.attempts;
    expect(replay).toMatchObject({ attemptId: replayed.result.attemptId, route: "run_flow", path: "replayed", status: "achieved", spend: { calls: 0 }, startedFrom: { route: "use", attemptId: explored.result.attemptId } });
    // The saved Flow's step ran and succeeded, as the run told it; the session's run detail, action records and runtime
    // events are what Core kept for it (this lane's replay keeps no action record and no judge trail: both are read as kept).
    expect(again.value.events.some((event) => event.type === "step" && event.state === "succeeded" && event.stepId.startsWith("node."))).toBe(true);
    const detail = replay!.runDetail as { summary?: { runId?: string; actionAttemptCount?: number } } | undefined;
    expect(detail?.summary?.runId).toBe(replay!.sessionRunId);
    expect(replay!.actions).toHaveLength(detail?.summary?.actionAttemptCount ?? -1);
    expect(replay!.runtimeEvents.length).toBeGreaterThan(0);
    expect(JSON.stringify(replay!.datasets.flatMap((dataset) => dataset.rows))).toContain("Clockmaking");

    // The saved Flow's run, recorded as a run of the Flow: Core's projection of what the engine traced, one action record per
    // press with its node, its action, its outcome and route. An exploring attempt ran no saved Flow, and has none.
    expect(attempt!.flowRuns).toEqual([]);
    expect(replay!.flowRuns).toHaveLength(1);
    const flowRun = replay!.flowRuns[0]!;
    expect(flowRun).toMatchObject({ sessionRunId: `${replay!.sessionRunId}.flow-run`, segmentRunId: replay!.sessionRunId });
    expect(flowRun.actions).toEqual([expect.objectContaining({ definitionId: FIND_LOANS, status: "succeeded", route: "success", nodeId: expect.stringMatching(/^node\./u) })]);
    expect(flowRun.runDetail).toMatchObject({ summary: { runId: flowRun.sessionRunId, status: "succeeded", actionAttemptCount: 1 }, actionAttempts: [{ definitionId: FIND_LOANS, status: "succeeded" }], recoveryAttempts: [], interventions: [] });
    // Every dataset carries the schema the store keeps, beside its rows.
    expect(replay!.datasets[0]?.schema).toMatchObject({ fields: [expect.objectContaining({ id: "title" }), expect.objectContaining({ id: "due" })] });
  });

  it("says each retry of a saved Flow's step, from what the engine traced", async () => {
    const lane = await fluxNodeLane(cleanups);
    await lane.run({ spec: unchecked(), inputs: { title: "Atlas" } }, learnAtlas);
    // The site answers the saved step's first press with a passing fault; the engine retries it, as every node retries.
    let presses = 0;
    lane.engine.over = () => (presses++ === 0 ? { status: "failed", route: "failed", message: "Page says: try again", failure: { category: "action_failed", code: "library.busy", retryable: true } } : undefined);
    const replayed = await lane.run({ name: "library.find-loans", inputs: { title: "Clock" } });
    lane.engine.over = undefined;
    expect(replayed.result).toMatchObject({ status: "achieved", path: "replayed", cost: { calls: 0 } });
    const read = await lane.fluxNodes.evidence(OWNER, replayed.result.runId);
    if (!read.ok) throw new Error(JSON.stringify(read.refusal));
    expect(fluxNodeRunEvidenceSchema.safeParse(read.value).success).toBe(true);
    const flowRun = read.value.attempts[0]!.flowRuns[0]!;
    expect(flowRun.actions.map((action) => [action.definitionId, action.status])).toEqual([[FIND_LOANS, "failed"], [FIND_LOANS, "succeeded"]]);
    const [failed, retried] = (flowRun.runDetail as { actionAttempts: { nodeId: string; metadata?: Record<string, unknown> }[] }).actionAttempts;
    // The rung the retry took and why, the recovery it chose and the attempt it answered: what the engine traced, nothing more.
    expect(failed).toMatchObject({ status: "failed", message: "Page says: try again", metadata: { recoverySelected: { kind: "retry_node", targetNodeId: failed!.nodeId } } });
    expect(retried).toMatchObject({ nodeId: failed!.nodeId, status: "succeeded", metadata: { retry: { attemptNumber: 2, rung: "retry_node" } } });
    expect(flowRun.runDetail).toMatchObject({
      summary: { actionAttemptCount: 2, failureCounts: { retries: 1 } },
      recoveryAttempts: [{ nodeId: failed!.nodeId, attemptId: `${failed!.nodeId}.attempt.1`, selectedKind: "retry_node", status: "selected" }]
    });
  });

  it("keeps an attempt's saved Flow run when a person carries the attempt on in a new segment", async () => {
    const lane = await fluxNodeLane(cleanups);
    await lane.run({ spec: unchecked(), inputs: { title: "Atlas" } }, learnAtlas);
    // The site breaks under the saved step and the run has no budget: the saved Flow's run fails in the attempt's first
    // segment, and the attempt ends with its budget gone, to be carried on.
    lane.engine.over = () => ({ status: "failed", route: "failed", message: "Page says: no search box here", failure: { category: "target_not_found", code: "library.no_search", retryable: false } });
    const first = await lane.run({ name: "library.find-loans", inputs: { title: "Clock" }, options: { budgetUsd: 0 } });
    lane.engine.over = undefined;
    expect(first.result).toMatchObject({ status: "budget_out", resumeHandle: expect.any(String) });
    const attemptId = first.result.attemptId!;

    // A person's "add budget and carry on": the FluxNode run resumed with added budget carries the same attempt on, in a
    // new segment (the service enters the carry-on decision itself, `../carry-on/`).
    const resumed = await lane.run({ resumeHandle: first.result.resumeHandle!, addBudgetUsd: 1 } as FluxNodeRunRequest, { script: [findLoans("Clock"), complete("Found the loans.")] });
    expect(resumed.result).toMatchObject({ attemptId });
    const carried = await lane.fluxNodes.evidence(OWNER, resumed.result.runId);
    if (!carried.ok) throw new Error(JSON.stringify(carried.refusal));
    expect(fluxNodeRunEvidenceSchema.safeParse(carried.value).success).toBe(true);
    const [segmented] = carried.value.attempts;
    // The same attempt, now on its carry-on segment; its saved Flow ran in the first segment, and that run is still there.
    expect(segmented).toMatchObject({ attemptId });
    expect(segmented!.flowRuns).toHaveLength(1);
    expect(segmented!.flowRuns[0]!.segmentRunId).not.toBe(segmented!.sessionRunId);
    expect(segmented!.flowRuns[0]!.actions).toEqual([expect.objectContaining({ definitionId: FIND_LOANS, status: "failed" })]);
    // And the first run's evidence names the same recorded Flow run.
    const before = await lane.fluxNodes.evidence(OWNER, first.result.runId);
    expect(before.ok && before.value.attempts[0]?.flowRuns.map((run) => run.sessionRunId)).toEqual([segmented!.flowRuns[0]!.sessionRunId]);
    expect(carried.value.gaps).toEqual([]);

    // The segments are kept in the runs' records, so a FluxNode service made again reads the same evidence back
    // (closed first, which waits for every record to be written).
    await lane.fluxNodes.close?.();
    const again = await lane.restart().evidence(OWNER, resumed.result.runId);
    expect(again.ok && again.value.attempts[0]?.flowRuns.map((run) => [run.sessionRunId, run.segmentRunId])).toEqual(segmented!.flowRuns.map((run) => [run.sessionRunId, run.segmentRunId]));
  });

  it("finds a saved Flow's run by its session, whatever the Flow's run listing answers", async () => {
    const lane = await fluxNodeLane(cleanups);
    await lane.run({ spec: unchecked(), inputs: { title: "Atlas" } }, learnAtlas);
    const replayed = await lane.run({ name: "library.find-loans", inputs: { title: "Clock" } });
    // The listing answers "no runs" when the typed run store cannot be opened (it falls back to an index that store leaves
    // empty): evidence that read the Flow's runs from it said "no Flow run" with no gap. It reads each session by its id.
    const listing = vi.spyOn(lane.service, "listFlowRunSummaries").mockResolvedValue({ runs: [], total: 0, limit: 100, offset: 0 });
    const read = await lane.fluxNodes.evidence(OWNER, replayed.result.runId);
    listing.mockRestore();
    if (!read.ok) throw new Error(JSON.stringify(read.refusal));
    expect(read.value.gaps).toEqual([]);
    expect(read.value.attempts[0]!.flowRuns).toEqual([expect.objectContaining({ sessionRunId: `${read.value.attempts[0]!.sessionRunId}.flow-run`, actions: [expect.objectContaining({ definitionId: FIND_LOANS, status: "succeeded" })] })]);
  });
});

describe("importing an exported Flow", () => {
  it("files it under a name in another project, where the next run replays it with no model call", async () => {
    const lane = await fluxNodeLane(cleanups);
    await lane.run({ spec: unchecked(), inputs: { title: "Atlas" } }, learnAtlas);
    const exported = await lane.fluxNodes.exportFlow(OWNER, "library.find-loans", { pin: false });
    if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
    expect(exported.value.flow.processing).toBeDefined();
    const home = (await lane.service.createProject({ name: "A clone", domainId: "library" })).id;

    const imported = await lane.fluxNodes.importFlow(OWNER, { flow: exported.value, name: "library.find-loans-copy", home: { projectId: home }, replace: false });
    if (!imported.ok) throw new Error(JSON.stringify(imported.refusal));
    expect(imported.value).toMatchObject({ name: "library.find-loans-copy", projectId: home, flowPath: "nodes/library/find-loans-copy", stepsDigest: exported.value.stepsDigest, created: true });
    expect((await lane.service.getFlow(home, imported.value.flowId)).metadata?.fluxNode).toMatchObject({ name: "library.find-loans-copy", specHash: imported.value.specHash });
    // The FluxNode living in the home project exports from there, by its home, as the version it was imported as.
    const homeExport = async () => {
      const read = await lane.fluxNodes.exportFlow(OWNER, "library.find-loans-copy", { pin: false, home: { projectId: home } });
      if (!read.ok) throw new Error(JSON.stringify(read.refusal));
      return read.value;
    };
    const asImported = await homeExport();
    expect(asImported).toMatchObject({ name: "library.find-loans-copy", flowId: imported.value.flowId, stepsDigest: exported.value.stepsDigest });
    expect((asImported.flow.saved as { stepsDigest?: string }).stepsDigest).toBe(exported.value.stepsDigest);

    const replayed = await lane.run({ name: "library.find-loans-copy", inputs: { title: "Birds" }, context: { home: { projectId: home } } });
    expect(replayed.asked).toHaveLength(0);
    expect(replayed.result).toMatchObject({ status: "achieved", path: "replayed", projectId: home, flowId: imported.value.flowId, cost: { calls: 0 } });
    expect(JSON.stringify(replayed.result.outputs)).toContain("Birds of the Coast");

    // One digest names the Flow everywhere: the one the source saved, the import's, its export's, and the one the replay
    // started from. The replay then keeps the Flow as it ran it, its declaration now on Birds: a version of its own, which
    // the next export names.
    const evidence = await lane.fluxNodes.evidence(OWNER, replayed.result.runId);
    expect(evidence.ok && evidence.value.attempts[0]?.startedFrom).toMatchObject({ route: "use", stepsDigest: exported.value.stepsDigest });
    const afterReplay = await homeExport();
    expect((afterReplay.flow.saved as { stepsDigest?: string; attemptId?: string }).attemptId).toBe(replayed.result.attemptId);
    expect(afterReplay.stepsDigest).toBe((afterReplay.flow.saved as { stepsDigest?: string }).stepsDigest);
    // Without its home the name is not the owner project's; a home that does not exist is refused.
    expect(await lane.fluxNodes.exportFlow(OWNER, "library.find-loans-copy", { pin: false })).toMatchObject({ ok: false, refusal: { code: "unknown_fluxnode" } });
    expect(await lane.fluxNodes.exportFlow(OWNER, "library.find-loans-copy", { pin: false, home: { projectId: "project.nowhere" } })).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });
  });

  it("refuses steps that are not the version the export names", async () => {
    const lane = await fluxNodeLane(cleanups);
    await lane.run({ spec: unchecked(), inputs: { title: "Atlas" } }, learnAtlas);
    const exported = await lane.fluxNodes.exportFlow(OWNER, "library.find-loans", { pin: false });
    if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
    const saved = exported.value.flow.saved as { steps: { position: number; actionId: string; input?: Record<string, unknown> }[] };
    const changed = { ...saved, steps: saved.steps.map((step) => ({ ...step, input: { ...(step.input ?? {}), changed: true } })) };
    expect(await lane.fluxNodes.importFlow(OWNER, { flow: { ...exported.value, flow: { ...exported.value.flow, saved: JSON.parse(JSON.stringify(changed)) } }, name: "library.changed", replace: false })).toMatchObject({ ok: false, refusal: { code: "invalid_request", issues: [{ code: "import_flow.steps_mismatch" }] } });
  });

  it("refuses a name taken by another spec unless replacing, and an export with nothing to replay or a spec that is not its own", async () => {
    const lane = await fluxNodeLane(cleanups);
    await lane.run({ spec: unchecked(), inputs: { title: "Atlas" } }, learnAtlas);
    const exported = await lane.fluxNodes.exportFlow(OWNER, "library.find-loans", { pin: false });
    if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
    const taken = await lane.fluxNodes.register(OWNER, { spec: fluxNodeSpecSchema.parse(unchecked({ name: "library.taken", goal: "List the loans due soon whose title has {title}." })) });
    if (!taken.ok) throw new Error(JSON.stringify(taken.refusal));

    const into = (flow: FluxNodeFlowExport, replace = false) => lane.fluxNodes.importFlow(OWNER, { flow, name: "library.taken", replace });
    expect(await into(exported.value)).toMatchObject({ ok: false, refusal: { code: "invalid_request", issues: [{ path: "/name", code: "import_flow.name_taken" }] } });
    const { saved: _steps, ...nothingLearned } = exported.value.flow;
    expect(await into({ ...exported.value, flow: nothingLearned })).toMatchObject({ ok: false, refusal: { code: "invalid_request", issues: [{ code: "import_flow.no_steps" }] } });
    expect(await into({ ...exported.value, specHash: "0".repeat(64) })).toMatchObject({ ok: false, refusal: { code: "invalid_request", issues: [{ code: "import_flow.spec_hash_mismatch" }] } });

    const replaced = await into(exported.value, true);
    if (!replaced.ok) throw new Error(JSON.stringify(replaced.refusal));
    expect(replaced.value).toMatchObject({ name: "library.taken", previousSpecHash: taken.value.specHash, created: true });
    const replayed = await lane.run({ name: "library.taken", inputs: { title: "Clock" } });
    expect(replayed.asked).toHaveLength(0);
    expect(replayed.result).toMatchObject({ status: "achieved", path: "replayed", specHash: replaced.value.specHash, cost: { calls: 0 } });
  });
});

describe("a run bound to an existing Flow", () => {
  it("runs a Flow the panel made as itself, says on it which FluxNode it is, and replays it by name", async () => {
    const lane = await fluxNodeLane(cleanups);
    const home = (await lane.service.createProject({ name: "Ana's work", domainId: "library" })).id;
    const panelFlow = await lane.service.createFlow({ projectId: home, name: "Loans I keep an eye on" });
    const context = { home: { projectId: home }, flowId: panelFlow.flowId };

    const bound = await lane.run({ spec: unchecked({ name: "panel.loans" }), inputs: { title: "Atlas" }, context }, { caller: ANA, ...learnAtlas });
    expect(bound.result).toMatchObject({ status: "achieved", path: "explored", projectId: home, flowId: panelFlow.flowId });
    expect((await lane.service.getFlow(home, panelFlow.flowId)).metadata?.fluxNode).toMatchObject({ name: "panel.loans", specHash: bound.result.specHash });
    expect((await lane.service.listFlows(home)).map((entry) => entry.flow.flowId)).toEqual([panelFlow.flowId]);

    const again = await lane.run({ name: "panel.loans", inputs: { title: "Clock" }, context }, { caller: ANA });
    expect(again.result).toMatchObject({ status: "achieved", path: "replayed", flowId: panelFlow.flowId, cost: { calls: 0 } });
  });

  it("refuses a Flow of another project, another FluxNode's Flow, and a name that lives in another Flow, with nothing made", async () => {
    const lane = await fluxNodeLane(cleanups);
    const home = (await lane.service.createProject({ name: "Ana's work", domainId: "library" })).id;
    const elsewhere = (await lane.service.createProject({ name: "Bo's work", domainId: "library" })).id;
    const foreign = await lane.service.createFlow({ projectId: elsewhere, name: "Not Ana's" });
    const panelFlow = await lane.service.createFlow({ projectId: home, name: "Loans I keep an eye on" });
    const second = await lane.service.createFlow({ projectId: home, name: "Another Flow" });
    await lane.run({ spec: unchecked({ name: "panel.loans" }), inputs: { title: "Atlas" }, context: { home: { projectId: home }, flowId: panelFlow.flowId } }, { caller: ANA, ...learnAtlas });
    const start = (request: Record<string, unknown>) => lane.fluxNodes.start(ANA, request as FluxNodeRunRequest);
    const bound = { code: "invalid_request", issues: [{ path: "/context/flowId", code: "run_context.flow_not_bound" }] };

    expect(await start({ spec: fluxNodeSpecSchema.parse(unchecked({ name: "panel.other" })), inputs: { title: "Atlas" }, context: { home: { projectId: home }, flowId: foreign.flowId } })).toMatchObject({ ok: false, refusal: bound });
    expect(await start({ spec: fluxNodeSpecSchema.parse(unchecked({ name: "panel.thief" })), inputs: { title: "Atlas" }, context: { home: { projectId: home }, flowId: panelFlow.flowId } })).toMatchObject({ ok: false, refusal: bound });
    expect(await start({ spec: fluxNodeSpecSchema.parse(unchecked({ name: "panel.loans", goal: "List the loans whose title has {title}, due first." })), inputs: { title: "Atlas" }, context: { home: { projectId: home }, flowId: second.flowId } })).toMatchObject({ ok: false, refusal: bound });
    expect(await start({ name: "panel.loans", inputs: { title: "Atlas" }, context: { home: { projectId: home }, flowId: second.flowId } })).toMatchObject({ ok: false, refusal: bound });
    expect(await start({ name: "panel.loans", inputs: { title: "Atlas" }, context: { flowId: panelFlow.flowId } })).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });

    expect((await lane.service.getFlow(elsewhere, foreign.flowId)).metadata?.fluxNode).toBeUndefined();
    expect((await lane.service.getFlow(home, second.flowId)).metadata?.fluxNode).toBeUndefined();
    expect((await lane.service.listFlows(home)).map((entry) => entry.flow.flowId).sort()).toEqual([panelFlow.flowId, second.flowId].sort());
    const listed = await lane.fluxNodes.list(ANA, { limit: 20 });
    expect(listed.ok && listed.value.runs).toHaveLength(1);
  });
});

describe("running an existing Flow by its id", () => {
  const chatSpec = { name: "chat.atlas-loans", runtime: "library", goal: "List my loans whose title has Atlas in it.", start: "library://account", scope: { acts: [] }, hasCheck: false, options: { judge: "off" } };

  it("runs a Flow that says its FluxNode as that FluxNode, and replays what it learned with no model call", async () => {
    const lane = await fluxNodeLane(cleanups);
    const home = (await lane.service.createProject({ name: "Ana's work", domainId: "library" })).id;
    const panelFlow = await lane.service.createFlow({ projectId: home, name: "Loans I keep an eye on" });
    await lane.run({ spec: unchecked({ name: "panel.loans" }), inputs: { title: "Atlas" }, context: { home: { projectId: home }, flowId: panelFlow.flowId } }, { caller: ANA, ...learnAtlas });

    const ran = await lane.run({ flow: { flowId: panelFlow.flowId }, inputs: { title: "Clock" }, context: { home: { projectId: home } } }, { caller: ANA });
    expect(ran.asked).toHaveLength(0);
    expect(ran.result).toMatchObject({ status: "achieved", path: "replayed", name: "panel.loans", flowId: panelFlow.flowId, projectId: home, cost: { calls: 0 } });
    expect(JSON.stringify(ran.result.outputs)).toContain("Clockmaking");
  });

  it("registers a Flow that says no FluxNode from its goal and the start given, under the chat's name, and replays the chat's task", async () => {
    const lane = await fluxNodeLane(cleanups);
    const home = (await lane.service.createProject({ name: "Ana's work", domainId: "library" })).id;
    const context = { home: { projectId: home }, taskIdentity: "words" };
    const first = await lane.run({ spec: chatSpec, context }, { caller: ANA, taskProcessing: { process: { columns: ["title", "due"] } }, script: [findLoans("Atlas"), complete("Found the loans.")] });
    expect(first.result).toMatchObject({ status: "achieved", path: "explored", projectId: home });
    // The Flow as the chat made it before chat work went through FluxNodes: it says no FluxNode.
    const flow = await lane.service.getFlow(home, first.result.flowId);
    await lane.service.saveFlow({ projectId: home, flow: { ...flow, metadata: { ...(flow.metadata ?? {}), fluxNode: null } } });
    lane.restart();

    // Its task keeps no start in this lane, so a run must say where to begin.
    expect(await lane.fluxNodes.start(ANA, { flow: { flowId: first.result.flowId }, context: { home: { projectId: home } } } as FluxNodeRunRequest)).toMatchObject({ ok: false, refusal: { code: "invalid_request", issues: [{ path: "/flow/flowId", code: "run_flow.not_runnable" }] } });
    // Registered from its words, as the chat registers them, the FluxNode declares no options: its replay is judged, as the
    // chat's is, and nothing is explored.
    const ran = await lane.run({ flow: { flowId: first.result.flowId, start: "library://account" }, context: { home: { projectId: home } } }, { caller: ANA });
    expect(ran.decisions).toHaveLength(0);
    expect(ran.asked.filter((request) => request.metadata?.source !== "instructionAuthority")).toEqual(ran.judgeCalls);
    expect(ran.result).toMatchObject({ status: "achieved", path: "replayed", flowId: first.result.flowId, projectId: home });
    expect(ran.result.name).toMatch(/^chat\.[0-9a-f]{40}$/u);
    expect((await lane.service.getFlow(home, first.result.flowId)).metadata?.fluxNode).toMatchObject({ name: ran.result.name, spec: { goal: chatSpec.goal, start: "library://account", runtime: "library" } });

    // Every later run of the Flow, by any client, names the same FluxNode.
    const again = await lane.run({ flow: { flowId: first.result.flowId }, context: { home: { projectId: home } } }, { caller: ANA });
    expect(again.decisions).toHaveLength(0);
    expect(again.result).toMatchObject({ status: "achieved", path: "replayed", name: ran.result.name, specHash: ran.result.specHash });
  });

  it("refuses a Flow of another project and a Flow given with no home, with nothing made", async () => {
    const lane = await fluxNodeLane(cleanups);
    const home = (await lane.service.createProject({ name: "Ana's work", domainId: "library" })).id;
    const elsewhere = (await lane.service.createProject({ name: "Bo's work", domainId: "library" })).id;
    const foreign = await lane.service.createFlow({ projectId: elsewhere, name: "Not Ana's" });
    const start = (request: Record<string, unknown>) => lane.fluxNodes.start(ANA, request as FluxNodeRunRequest);
    expect(await start({ flow: { flowId: foreign.flowId, start: "library://account" }, context: { home: { projectId: home } } })).toMatchObject({ ok: false, refusal: { code: "invalid_request", issues: [{ path: "/flow/flowId", code: "run_flow.not_runnable" }] } });
    expect(await start({ flow: { flowId: foreign.flowId } })).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });
    expect((await lane.service.getFlow(elsewhere, foreign.flowId)).metadata?.fluxNode).toBeUndefined();
    expect(await lane.fluxNodes.list(ANA, { limit: 5 })).toEqual({ ok: true, value: { runs: [] } });
  });
});

describe("exporting an existing Flow by its id", () => {
  const chatSpec = { name: "chat.atlas-loans", runtime: "library", goal: "List my loans whose title has Atlas in it.", start: "library://account", scope: { acts: [] }, hasCheck: false, options: { judge: "off" } };

  it("exports a Flow that is no FluxNode's yet, changing nothing, as a document an import takes and a run then replays", async () => {
    const lane = await fluxNodeLane(cleanups);
    const home = (await lane.service.createProject({ name: "Ana's work", domainId: "library" })).id;
    const first = await lane.run({ spec: chatSpec, context: { home: { projectId: home }, taskIdentity: "words" } }, { taskProcessing: { process: { columns: ["title", "due"] } }, script: [findLoans("Atlas"), complete("Found the loans.")] });
    // The Flow as the chat made it before chat work went through FluxNodes: it says no FluxNode.
    const flow = await lane.service.getFlow(home, first.result.flowId);
    await lane.service.saveFlow({ projectId: home, flow: { ...flow, metadata: { ...(flow.metadata ?? {}), fluxNode: null } } });
    lane.restart();

    const exported = await lane.fluxNodes.exportFlowById(OWNER, { flowId: first.result.flowId, home: { projectId: home }, start: "library://account" });
    if (!exported.ok) throw new Error(JSON.stringify(exported.refusal));
    expect(exported.value).toMatchObject({ flowId: first.result.flowId, pinned: false, flowVersion: 1, flow: { artifact: { metadata: { fluxNode: { name: exported.value.name, specHash: exported.value.specHash, spec: { goal: chatSpec.goal, start: "library://account", runtime: "library" } } } } } });
    expect(exported.value.name).toMatch(/^chat\.[0-9a-f]{40}$/u);
    expect((exported.value.flow.saved as { stepsDigest?: string }).stepsDigest).toBe(exported.value.stepsDigest);
    expect(exported.value.flow.processing).toBeDefined();
    // An export changes nothing: the Flow still says no FluxNode, and none is registered there.
    expect((await lane.service.getFlow(home, first.result.flowId)).metadata?.fluxNode).toBeNull();

    const clone = (await lane.service.createProject({ name: "A clone", domainId: "library" })).id;
    const imported = await lane.fluxNodes.importFlow(OWNER, { flow: exported.value, home: { projectId: clone }, replace: false });
    if (!imported.ok) throw new Error(JSON.stringify(imported.refusal));
    expect(imported.value).toMatchObject({ name: exported.value.name, projectId: clone, stepsDigest: exported.value.stepsDigest });
    const replayed = await lane.run({ name: exported.value.name, context: { home: { projectId: clone } } });
    expect(replayed.decisions).toHaveLength(0);
    expect(replayed.result).toMatchObject({ status: "achieved", path: "replayed", projectId: clone, flowId: imported.value.flowId });
  });

  it("exports a Flow that is a FluxNode's exactly as the export by its name, and refuses another project's Flow", async () => {
    const lane = await fluxNodeLane(cleanups);
    const home = (await lane.service.createProject({ name: "Ana's work", domainId: "library" })).id;
    const panelFlow = await lane.service.createFlow({ projectId: home, name: "Loans I keep an eye on" });
    await lane.run({ spec: unchecked({ name: "panel.loans" }), inputs: { title: "Atlas" }, context: { home: { projectId: home }, flowId: panelFlow.flowId } }, learnAtlas);
    const byId = await lane.fluxNodes.exportFlowById(OWNER, { flowId: panelFlow.flowId, home: { projectId: home } });
    const byName = await lane.fluxNodes.exportFlow(OWNER, "panel.loans", { pin: false, home: { projectId: home } });
    if (!byId.ok || !byName.ok) throw new Error("an export was refused");
    const { exportedAt: _one, ...sameById } = byId.value;
    const { exportedAt: _two, ...sameByName } = byName.value;
    expect(sameById).toEqual(sameByName);

    const elsewhere = (await lane.service.createProject({ name: "Bo's work", domainId: "library" })).id;
    const foreign = await lane.service.createFlow({ projectId: elsewhere, name: "Not Ana's" });
    expect(await lane.fluxNodes.exportFlowById(OWNER, { flowId: foreign.flowId, home: { projectId: home } })).toMatchObject({ ok: false, refusal: { code: "invalid_request", issues: [{ path: "/flow/flowId", code: "run_flow.not_runnable" }] } });
    expect(await lane.fluxNodes.exportFlowById(OWNER, { flowId: panelFlow.flowId, home: { projectId: "project.nowhere" } })).toMatchObject({ ok: false, refusal: { code: "invalid_request" } });
  });
});
