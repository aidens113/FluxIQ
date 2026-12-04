// @fluxiq-test-group real-sql
// A model that keeps being paid for and never answers, on the real service with a scripted model and the lending library
// (`../../library-lane.ts`) and a clock that moves only when the run waits (`../simulated-clock.ts`). What ends such a run is
// its purse (t1131 finding 5): a reply that starts and drops, and one that never comes, were each charged nothing, so the
// purse never moved and the model was asked without end. What the provider refuses is still charged nothing (t966).
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AutomationNodeExecutionResult } from "../../../../../nodes/index.ts";
import { JUDGE_USAGE } from "../../../../../tests/service-bootstrap/tests/fixtures.ts";
import { complete } from "../../../../answer-first/tests/fake-library.ts";
import { findLoans, findLoansSpec, fluxNodeLane } from "../../library-lane.ts";
import { ATLAS, DROPPED_USD, dropping, expectWaitsForSetup, judged, passing, providerFailing, TEN_MINUTES_MS } from "../failing.ts";
import { simulatedClock, type SimulatedClock } from "../simulated-clock.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const BUDGET_USD = 0.03;
const BROKEN: AutomationNodeExecutionResult = { status: "failed", route: "failed", message: "No search box here", failure: { category: "target_not_found", code: "library.no_search", retryable: false } };

/** The run ended on its purse, its spend within the one reply a call may cost past what it was held at. */
function expectPurseEndedIt(run: { result: { status: string; cost: { usd: number } } }, clock: SimulatedClock): void {
  expect(run.result.status).toBe("budget_out");
  expect(run.result.cost.usd).toBeGreaterThan(BUDGET_USD / 2);
  expect(run.result.cost.usd).toBeLessThanOrEqual(BUDGET_USD + DROPPED_USD);
  // Paced like every other failure, and not asked for ever: the purse says how often.
  expect(clock.askedAt.length).toBeGreaterThan(2);
  expect(clock.askedAt.length).toBeLessThanOrEqual(BUDGET_USD / 0.001);
}

/** A model service that falls silent, or never answers within its time: nothing measured, so each is charged its hold. */
const silent = (clock: () => SimulatedClock) => providerFailing(clock, "llm.provider_timeout");

describe("a model that keeps being paid for and never answers", () => {
  it.each([["its replies start and drop", dropping], ["they start and fall silent", silent]] as const)("t1131 finding 5: exploring, the purse ends the run when %s", async (_name, failing) => {
    const lane = await fluxNodeLane(cleanups, { arriving: true });
    const clock: SimulatedClock = simulatedClock(lane);
    const run = await clock.run({ spec: findLoansSpec(), inputs: { title: "Atlas" }, options: { budgetUsd: BUDGET_USD } }, { script: [findLoans("Atlas"), ...failing(() => clock)], answers: passing });
    expectPurseEndedIt(run, clock);
  });

  it.each([["its replies start and drop", dropping], ["they start and fall silent", silent]] as const)("t1131 finding 5: judging, the purse ends the run when %s", async (_name, failing) => {
    const lane = await fluxNodeLane(cleanups, { arriving: true });
    const clock: SimulatedClock = simulatedClock(lane);
    const run = await clock.run({ spec: judged(), inputs: { title: "Atlas" }, options: { budgetUsd: BUDGET_USD } }, { taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")], judge: failing(() => clock) });
    expectPurseEndedIt(run, clock);
  });

  it.each([["its replies start and drop", dropping], ["they start and fall silent", silent]] as const)("t1131 finding 5: repairing a replay, the purse ends the run when %s", async (_name, failing) => {
    const lane = await fluxNodeLane(cleanups, { arriving: true });
    const first = await lane.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")], answers: passing });
    expect(first.result).toMatchObject({ status: "achieved", path: "explored" });
    lane.engine.over = () => BROKEN;
    const clock: SimulatedClock = simulatedClock(lane);
    const run = await clock.run({ name: "library.find-loans", inputs: { title: "Clock" }, options: { budgetUsd: BUDGET_USD } }, { script: failing(() => clock), answers: passing });
    expectPurseEndedIt(run, clock);
  });

  it("t966: what the provider refuses is charged nothing, however long it goes on", async () => {
    const lane = await fluxNodeLane(cleanups);
    const clock: SimulatedClock = simulatedClock(lane, { stopAtMs: TEN_MINUTES_MS });
    const run = await clock.run({ spec: findLoansSpec(), inputs: { title: "Atlas" }, options: { budgetUsd: BUDGET_USD } }, { script: [findLoans("Atlas"), ...providerFailing(() => clock, "llm.provider_http_error", 503)], answers: passing });
    expect(run.result.status).toBe("stopped");
    expect(clock.askedAt).toHaveLength(15);
    // The one decision that answered, and nothing else.
    expect(run.result.cost.usd).toBeCloseTo(0.001, 9);
  });
});

describe("a model whose replies take longer than it may be silent", () => {
  it("t1131 finding 5: a run is answered by each of them, asked once and charged once for each", async () => {
    const took: number[] = [];
    const lane = await fluxNodeLane(cleanups, { arriving: async (progress) => {
      const from = Date.now();
      for (let piece = 0; piece < 8; piece += 1) {
        progress();
        await new Promise((resolve) => { setTimeout(resolve, 200); });
      }
      took.push(Date.now() - from);
    } });
    const run = await lane.run({ spec: judged(), inputs: { title: "Atlas" }, overrides: { deadlines: { llmCallMs: 1_000 } } }, { taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")] });
    expect(run.result.status).toBe("achieved");
    expect(Math.min(...took)).toBeGreaterThan(1_000);
    expect(run.result.cost.calls).toBe(run.asked.length);
    const judging = run.judgeCalls.length;
    expect(run.result.cost.usd).toBeCloseTo((run.asked.length - judging) * 0.001 + judging * JUDGE_USAGE.estimatedCostUsd, 9);
  });
});

/** A budget far past what asking it a few times costs, so what ends the run is never the purse. */
const AMPLE_USD = 5;

/** Asked five times with no sign of a reply, waited out as any silence, each ask charged, and then the person is told why. */
function expectWaitsForAPerson(run: { result: Parameters<typeof expectWaitsForSetup>[0] & { cost: { usd: number } } }, clock: SimulatedClock): void {
  expectWaitsForSetup(run.result, /did not finish answering in the time/iu);
  expect(clock.askedAt).toHaveLength(5);
  expect(clock.waits).toEqual([1_000, 2_000, 4_000, 8_000]);
  expect(run.result.cost.usd).toBeGreaterThanOrEqual(0.005);
}

describe("a model that gives no sign of a reply and runs out of time every time", () => {
  it("t1131 finding 5: exploring, the run waits for a person after five asks, and a resume asks it again", async () => {
    const lane = await fluxNodeLane(cleanups);
    const clock: SimulatedClock = simulatedClock(lane);
    const run = await clock.run({ spec: findLoansSpec(), inputs: { title: "Atlas" }, options: { budgetUsd: AMPLE_USD } }, { taskProcessing: ATLAS, script: [findLoans("Atlas"), ...silent(() => clock)], answers: passing });
    expectWaitsForAPerson(run, clock);

    const resumed = await lane.run({ resumeHandle: run.result.resumeHandle! }, { taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")], answers: passing });
    expect(resumed.result).toMatchObject({ status: "achieved", attemptId: run.result.attemptId });
  });

  it("t1131 finding 5: judging, the run waits for a person after five asks", async () => {
    const lane = await fluxNodeLane(cleanups);
    const clock: SimulatedClock = simulatedClock(lane);
    const run = await clock.run({ spec: judged(), inputs: { title: "Atlas" }, options: { budgetUsd: AMPLE_USD } }, { taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")], judge: silent(() => clock) });
    expectWaitsForAPerson(run, clock);
  });

  it("t1131 finding 5: repairing a replay, the run waits for a person after five asks", async () => {
    const lane = await fluxNodeLane(cleanups);
    const first = await lane.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")], answers: passing });
    expect(first.result).toMatchObject({ status: "achieved", path: "explored" });
    lane.engine.over = () => BROKEN;
    const clock: SimulatedClock = simulatedClock(lane);
    const run = await clock.run({ name: "library.find-loans", inputs: { title: "Clock" }, options: { budgetUsd: AMPLE_USD } }, { script: silent(() => clock), answers: passing });
    expectWaitsForAPerson(run, clock);
  });
});
