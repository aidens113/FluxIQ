// @fluxiq-test-group real-sql
// A press that failed keeps its attempts in the stored run detail, exactly as one that succeeded does (t1138), through a
// FluxNode run on the lending library (`../../tests/harness/`). A replay runs the saved Flow under its own session,
// `<segment>.flow-run` (`../../../answer-first/flow-run/flow-run.ts`), which ends `failed` where the Flow stopped: that
// session's detail is the one that holds what each press came to, and it keeps it when the attempt goes on to repair the
// Flow and ends achieved. The segment's own session is where the attempt's rows live: it holds no presses, whatever they came to.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../../core/index.ts";
import type { AutomationNodeExecutionResult } from "../../../../nodes/index.ts";
import { complete, runNode } from "../../../answer-first/tests/fake-library.ts";
import { LOANS_OUTPUT } from "../../../answer-first/tests/fake-library-engine.ts";
import { fluxNodeHarness, passes } from "../../tests/harness/fluxnode-harness.ts";
import { FIND_LOANS, OWNER } from "../../tests/library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const NAME = "library.find-loans";
const failing = (retryable: boolean): AutomationNodeExecutionResult => ({ status: "failed", route: "failed", message: "Page says: no search box here", failure: { category: "target_not_found", code: "library.no_search", retryable } });
/** The fix a repair makes: the same read kept under another label, so it is another step. */
const FIXED: JsonObject = { ...LOANS_OUTPUT, label: "Loans by title" };
const REPAIR = { script: [runNode("find.fixed", FIND_LOANS, { title: "Birds", recordOutput: FIXED }, [], { add: true }), complete("Found the loans.")] };
const onlyTheSavedStepFails = (retryable: boolean) => (parameters: Readonly<Record<string, unknown>>) => ((parameters.recordOutput as JsonObject | undefined)?.label === LOANS_OUTPUT.label ? failing(retryable) : undefined);

type Harness = Awaited<ReturnType<typeof fluxNodeHarness>>;

/** The project's sessions that a run left since `before`, with the presses each one's stored detail and its action listing hold. */
async function pressesOf(h: Harness, projectId: string, before: ReadonlySet<string>) {
  const kept: { flowRun: boolean; status: string; presses: unknown[]; count: number | undefined; listed: string[] }[] = [];
  for (const { runId, status } of await h.sessionsOf(projectId)) {
    if (before.has(runId)) continue;
    const detail = await h.detailOf(projectId, runId);
    const { actions } = await h.service.listFlowRunActions({ projectId, runId, limit: 100, offset: 0 });
    kept.push({ flowRun: runId.endsWith(".flow-run"), status, presses: (detail?.actionAttempts ?? []).map((attempt) => [attempt.definitionId, attempt.status, attempt.failure?.code]), count: detail?.summary.actionAttemptCount, listed: actions.map((action) => action.status) });
  }
  return { flowRuns: kept.filter((each) => each.flowRun), segments: kept.filter((each) => !each.flowRun) };
}

async function learned() {
  const h = await fluxNodeHarness(cleanups);
  await h.learned();
  const projectId = await h.projectIdOf();
  const before = new Set((await h.sessionsOf(projectId)).map((session) => session.runId));
  return { h, projectId, before };
}

const FAILED = [FIND_LOANS, "failed", "library.no_search"];
const times = <T>(count: number, value: T): T[] => Array.from({ length: count }, () => value);

describe("a press that failed in a FluxNode run", () => {
  it.each([["once", false, 1], ["and every retry of it", true, 4]] as const)("in a replay keeps its attempts, %s, when the attempt then repairs the Flow", async (_name, retryable, count) => {
    const { h, projectId, before } = await learned();
    h.engine.over = onlyTheSavedStepFails(retryable);
    const { result } = await h.run({ name: NAME, inputs: { title: "Birds" } }, { ...REPAIR, answers: passes });
    expect(result).toMatchObject({ status: "achieved", path: "repaired" });
    const { flowRuns, segments } = await pressesOf(h, projectId, before);
    expect(flowRuns).toEqual([{ flowRun: true, status: "failed", presses: times(count, FAILED), count, listed: times(count, "failed") }]);
    expect(segments).toEqual([expect.objectContaining({ status: "succeeded", presses: [] })]);

    // The run's evidence gives the same detail, named as the saved Flow's run of this attempt.
    const evidence = await h.fluxNodes.evidence(OWNER, result.runId);
    if (!evidence.ok) throw new Error(JSON.stringify(evidence.refusal));
    expect(evidence.value.gaps).toEqual([]);
    const [flowRun] = evidence.value.attempts[0]!.flowRuns;
    expect((flowRun!.runDetail as { actionAttempts: { status: string }[] }).actionAttempts.map((attempt) => attempt.status)).toEqual(times(count, "failed"));

    // And it is what is stored, not what this process still holds.
    await h.restartCore();
    expect((await pressesOf(h, projectId, before)).flowRuns).toEqual(flowRuns);
  });

  it("in a replay that ends with nothing more to spend keeps its attempts", async () => {
    const { h, projectId, before } = await learned();
    h.engine.over = () => failing(false);
    const { result } = await h.run({ name: NAME, inputs: { title: "Birds" }, options: { budgetUsd: 0 } });
    expect(result.status).toBe("budget_out");
    expect((await pressesOf(h, projectId, before)).flowRuns).toEqual([expect.objectContaining({ status: "failed", presses: [FAILED] })]);
  });

  it("whose node threw keeps its attempt", async () => {
    const { h, projectId, before } = await learned();
    h.engine.over = () => { throw new Error("The library closed its door."); };
    await h.run({ name: NAME, inputs: { title: "Birds" }, options: { budgetUsd: 0 } });
    expect((await pressesOf(h, projectId, before)).flowRuns).toEqual([expect.objectContaining({ status: "failed", presses: [[FIND_LOANS, "failed", undefined]] })]);
  });

  it("before the person stopped the run keeps its attempts", async () => {
    const { h, projectId, before } = await learned();
    let presses = 0;
    let pressed!: () => void;
    let release!: () => void;
    const second = new Promise<void>((resolve) => { pressed = resolve; });
    const held = new Promise<void>((resolve) => { release = resolve; });
    h.engine.over = async () => {
      presses += 1;
      if (presses === 1) return failing(true);
      pressed();
      await held;
      return failing(true);
    };
    const run = await h.start({ name: NAME, inputs: { title: "Birds" } });
    await second;
    await run.stop("Stopped by the test.");
    release();
    expect((await run.end).result.status).toBe("stopped");
    const [flowRun] = (await pressesOf(h, projectId, before)).flowRuns;
    expect(flowRun).toMatchObject({ status: "cancelled" });
    // The press still under way when the person stopped it had not ended, so it came to nothing a record can say.
    expect(flowRun!.presses).toEqual([FAILED]);
  });

  it("keeps what a press that succeeded keeps, and no less", async () => {
    const { h, projectId, before } = await learned();
    const { result } = await h.run({ name: NAME, inputs: { title: "Birds" } }, { answers: passes });
    expect(result).toMatchObject({ status: "achieved", path: "replayed" });
    const { flowRuns, segments } = await pressesOf(h, projectId, before);
    expect(flowRuns).toEqual([{ flowRun: true, status: "succeeded", presses: [[FIND_LOANS, "succeeded", undefined]], count: 1, listed: ["succeeded"] }]);
    expect(segments).toEqual([expect.objectContaining({ presses: [] })]);
  });
});
