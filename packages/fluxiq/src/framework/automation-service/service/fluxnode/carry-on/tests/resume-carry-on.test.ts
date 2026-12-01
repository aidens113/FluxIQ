// @fluxiq-test-group real-sql
// A FluxNode resume carries the same attempt on (t1114 B14; user: "Carry on" continues the attempt with added budget and
// never starts a fresh attempt that spends a new run's whole budget). On the real service with a scripted model and the
// lending library (`../../tests/library-lane.ts`): the resumed run goes on inside the carry-on decision (`../`), so its
// attempt keeps its id, its record and what it already did, and its purse is what was left plus what was added. No live
// model, no browser, no money.
import { parseFluxNodeRunRequest, type FluxNodeRunRequest, type FluxNodeRunResult } from "@fluxiq/contracts/fluxnode";
import { afterEach, describe, expect, it, vi } from "vitest";
import { complete } from "../../../answer-first/tests/fake-library.ts";
import { findLoans, findLoansSpec, fluxNodeLane, OWNER, person, type FluxNodeLane } from "../../tests/library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const ANA = person("user.ana");
const BY_TITLE = { process: { where: [{ field: "title", contains: { $input: "title", test: "Atlas" } }], columns: ["title", "due"] } };
const unchecked = () => findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off" } });
const NO_SEARCH = { status: "failed" as const, route: "failed" as const, message: "Page says: no search box here", failure: { category: "target_not_found" as const, code: "library.no_search", retryable: false } };

/** The attempt as its evidence reads it, for the person whose run it is. */
async function attemptOf(lane: FluxNodeLane, caller: Parameters<FluxNodeLane["fluxNodes"]["evidence"]>[0], runId: string) {
  const read = await lane.fluxNodes.evidence(caller, runId);
  if (!read.ok) throw new Error(JSON.stringify(read.refusal));
  return read.value.attempts[0]!;
}

/** An exploring attempt whose budget pays for its first call only: it finds the loans, then ends `budget_out`. */
async function budgetGone(lane: FluxNodeLane): Promise<FluxNodeRunResult> {
  const first = await lane.run({ spec: { ...unchecked(), options: { judge: "off", budgetUsd: 0.0015 } }, inputs: { title: "Atlas" } }, { script: [findLoans("Atlas"), complete("Found the loans.")] });
  expect(first.result).toMatchObject({ status: "budget_out", resumeHandle: expect.any(String), attemptId: expect.any(String) });
  return first.result;
}

describe("a FluxNode resume", () => {
  it("after the budget ran out carries the same attempt on, with what was left plus what was added, and never a fresh purse", async () => {
    const lane = await fluxNodeLane(cleanups);
    const first = await budgetGone(lane);
    const before = await attemptOf(lane, OWNER, first.runId);
    expect(before).toMatchObject({ attemptId: first.attemptId, status: "budget_out" });

    // With nothing added there is nothing to carry it on with: refused in the decision's words, and nothing starts.
    const listed = await lane.fluxNodes.list(OWNER, { limit: 50 });
    const bare = await lane.fluxNodes.start(OWNER, { resumeHandle: first.resumeHandle! } as FluxNodeRunRequest);
    expect(bare).toMatchObject({ ok: false, refusal: { code: "invalid_request", message: "That attempt ran out of budget, so carrying it on needs some budget added.", issues: [{ path: "/resumeHandle", code: "resume.no_budget_added" }] } });
    const listedAfter = await lane.fluxNodes.list(OWNER, { limit: 50 });
    expect(listedAfter.ok && listedAfter.value.runs.map((run) => run.runId)).toEqual(listed.ok && listed.value.runs.map((run) => run.runId));
    expect(await attemptOf(lane, OWNER, first.runId)).toMatchObject({ status: "budget_out", budgetUsd: before.budgetUsd, spend: before.spend });

    // With a dollar added it goes on as the same attempt, from the loans it already found: its purse is what was left and what was added.
    // (It declares its processing again before completing: see the known defect below.)
    const carried = await lane.run({ resumeHandle: first.resumeHandle!, addBudgetUsd: 1 } as FluxNodeRunRequest, { taskProcessing: BY_TITLE, script: [complete("Found the loans.")] });
    expect(carried.result).toMatchObject({ status: "achieved", attemptId: first.attemptId });
    expect(JSON.stringify(carried.result.outputs)).toContain("Atlas of Rivers");
    expect(carried.decisions).toHaveLength(2);
    const after = await attemptOf(lane, OWNER, carried.result.runId);
    expect(after).toMatchObject({ attemptId: first.attemptId, status: "achieved", budgetUsd: before.budgetUsd + 1 });
    expect(after.spend.usd - before.spend.usd).toBeLessThanOrEqual(Math.max(0, before.budgetUsd - before.spend.usd) + 1);
    // Its act record and steps go on from the first segment's: one attempt, two segments.
    expect(after.sessionRunId).not.toBe(before.sessionRunId);
    expect(after.startedAt).toBe(before.startedAt);

    // The attempt reached its result, so its first run's handle has nothing left to carry on, and starts no fresh attempt.
    const again = await lane.fluxNodes.start(OWNER, { resumeHandle: first.resumeHandle!, addBudgetUsd: 1 } as FluxNodeRunRequest);
    expect(again).toMatchObject({ ok: false, refusal: { code: "invalid_request", issues: [{ code: "resume.achieved" }] } });
  });

  it("after a person's Stop carries the same attempt on from what it already did", async () => {
    const lane = await fluxNodeLane(cleanups);
    // The model's second decision waits until the person has stopped the run, as a slow call does.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const slowCall = async () => {
      await held;
      return complete("Found the loans.");
    };
    const model = lane.arm({ script: [findLoans("Atlas"), slowCall] });
    const request = parseFluxNodeRunRequest({ spec: unchecked(), inputs: { title: "Atlas" } });
    if (!request.ok) throw new Error(JSON.stringify(request.issues));
    const started = await lane.fluxNodes.start(ANA, request.value as FluxNodeRunRequest);
    if (!started.ok) throw new Error(JSON.stringify(started.refusal));
    const runId = started.value.runId;
    while (model.decisions().length < 2) await new Promise((resolve) => setTimeout(resolve, 50));
    const stopping = lane.fluxNodes.stop(ANA, runId, {});
    release();
    await stopping;
    const stopped = await ended(lane, runId);
    expect(stopped).toMatchObject({ status: "stopped", resumeHandle: expect.any(String), attemptId: expect.any(String) });
    const before = await attemptOf(lane, ANA, runId);
    expect(before).toMatchObject({ attemptId: stopped.attemptId, status: "stopped_by_person" });

    // Carried on with a dollar added: the same attempt, which does not find the loans again, and a purse of what was left plus the dollar.
    const carried = await lane.run({ resumeHandle: stopped.resumeHandle!, addBudgetUsd: 1 } as FluxNodeRunRequest, { caller: ANA, taskProcessing: BY_TITLE, script: [complete("Found the loans.")] });
    expect(carried.result).toMatchObject({ status: "achieved", attemptId: stopped.attemptId });
    expect(carried.decisions).toHaveLength(2);
    const after = await attemptOf(lane, ANA, carried.result.runId);
    expect(after).toMatchObject({ attemptId: stopped.attemptId, status: "achieved", budgetUsd: before.budgetUsd + 1, startedAt: before.startedAt });
    expect(after.spend.usd - before.spend.usd).toBeLessThanOrEqual(Math.max(0, before.budgetUsd - before.spend.usd) + 1);
    // The rows the first segment found are the result's: carried on, not found again.
    expect(JSON.stringify(carried.result.outputs)).toContain("Atlas of Rivers");
  });

  it("after a saved Flow failed and the budget ran out goes on as the same attempt with the added purse", async () => {
    const lane = await fluxNodeLane(cleanups);
    await lane.run({ spec: unchecked(), inputs: { title: "Atlas" } }, { script: [findLoans("Atlas"), complete("Found the loans.")] });
    lane.engine.over = () => NO_SEARCH;
    const first = await lane.run({ name: "library.find-loans", inputs: { title: "Clock" }, options: { budgetUsd: 0 } });
    lane.engine.over = undefined;
    expect(first.result).toMatchObject({ status: "budget_out", attemptId: expect.any(String) });
    const before = await attemptOf(lane, OWNER, first.result.runId);
    const carried = await lane.run({ resumeHandle: first.result.resumeHandle!, addBudgetUsd: 1 } as FluxNodeRunRequest, { script: [findLoans("Clock"), complete("Found the loans.")] });
    expect(carried.result.attemptId).toBe(first.result.attemptId);
    expect(await attemptOf(lane, OWNER, carried.result.runId)).toMatchObject({ attemptId: first.result.attemptId, budgetUsd: before.budgetUsd + 1, startedAt: before.startedAt });
  });

  // KNOWN DEFECT (B14 report, not this resume's): a carried-on attempt whose earlier segment published nothing cannot
  // complete unless its model declares its processing again. On carrying on, `carriedOn`
  // (`../../../answer-first/attempt/run-attempt.ts`) restores the result anyway, finds no evidence, and marks its source
  // unavailable, so the completion after its own read is refused `answer_first.processing_source_missing` with 0 rows. A
  // fresh attempt in the same place completes. This starts failing, and becomes a plain `it`, once it is fixed.
  it.fails("after a saved Flow failed and the budget ran out reaches its result once carried on", async () => {
    const lane = await fluxNodeLane(cleanups);
    await lane.run({ spec: unchecked(), inputs: { title: "Atlas" } }, { script: [findLoans("Atlas"), complete("Found the loans.")] });
    lane.engine.over = () => NO_SEARCH;
    const first = await lane.run({ name: "library.find-loans", inputs: { title: "Clock" }, options: { budgetUsd: 0 } });
    lane.engine.over = undefined;
    const carried = await lane.run({ resumeHandle: first.result.resumeHandle!, addBudgetUsd: 1 } as FluxNodeRunRequest, { script: [findLoans("Clock"), complete("Found the loans.")] });
    expect(carried.result).toMatchObject({ status: "achieved", attemptId: first.result.attemptId });
  });
});

/** The run's result once it has ended, read to its last event. */
async function ended(lane: FluxNodeLane, runId: string): Promise<FluxNodeRunResult> {
  const stream = await lane.fluxNodes.events(ANA, runId, 0, new AbortController().signal);
  if (!stream.ok) throw new Error(JSON.stringify(stream.refusal));
  for await (const event of stream.value) void event;
  const state = await lane.fluxNodes.get(ANA, runId);
  if (!state.ok || !state.value.result) throw new Error("the run has no result after its ended event");
  return state.value.result as FluxNodeRunResult;
}
