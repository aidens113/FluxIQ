// @fluxiq-test-group real-sql
// Exploring on a model that fails, on the real service with a scripted model and the lending library (`../../library-lane.ts`) and a clock that
// moves only when the run waits (`../simulated-clock.ts`), t1131. A script that is done and throws was asked over 900 times
// in minutes (t1136): here it is asked 5 times in 15 seconds and then waits for the person, and a model that throws something
// new each time is asked 15 times in the first 10 minutes, each charged. What only a person can put right is asked once and
// the run waits for them, saying the cause in plain words; what may pass is waited for and the run goes on; and replies
// that cannot be used are asked for again at the same growing pace.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FluxNodeRunRequest } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../../../../core/index.ts";
import { complete } from "../../../../answer-first/tests/fake-library.ts";
import { findLoans, findLoansSpec, fluxNodeLane } from "../../library-lane.ts";
import { ATLAS, comeBackLater, expectWaitsForSetup, MANY, passing, PERMANENT, providerFailing, scriptDone, TEN_MINUTES_MS, TEN_MINUTES_OF_WAITS, throwing } from "../failing.ts";
import { simulatedClock, type SimulatedClock } from "../simulated-clock.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

describe("exploring on a model that fails", () => {
  it("t1131 finding 12: asks a dead script 5 times in 15 seconds, then waits for the person with what was thrown, every ask charged", async () => {
    const lane = await fluxNodeLane(cleanups);
    const clock: SimulatedClock = simulatedClock(lane, { stopAtMs: TEN_MINUTES_MS });
    const run = await clock.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { taskProcessing: ATLAS, script: [findLoans("Atlas"), ...scriptDone(() => clock)], answers: passing });

    expect(clock.askedAt).toEqual([0, 1_000, 3_000, 7_000, 15_000]);
    expect(clock.waits).toEqual([1_000, 2_000, 4_000, 8_000]);
    expectWaitsForSetup(run.result, /Error: the scripted model was asked for more than its script/u);
    expect(run.result.cost.usd).toBeGreaterThan(0.004);
    expect(JSON.stringify(run.events)).toContain("Asking the model failed (Error: the scripted model was asked for more than its script), so I am waiting 8 seconds and then asking again");

    // It ended no task: carried on, it goes on from what it had.
    const resumed = await lane.run({ resumeHandle: run.result.resumeHandle! } as FluxNodeRunRequest, { taskProcessing: ATLAS, script: [complete("Found the loans.")], answers: passing });
    expect(resumed.result).toMatchObject({ status: "achieved", attemptId: run.result.attemptId });
  });

  it("asks a model that throws something new each time 15 times in the first 10 minutes, each wait longer than the last, and a Stop ends it", async () => {
    const lane = await fluxNodeLane(cleanups);
    const clock: SimulatedClock = simulatedClock(lane, { stopAtMs: TEN_MINUTES_MS });
    const run = await clock.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { script: [findLoans("Atlas"), ...throwing(() => clock)], answers: passing });

    expect(clock.askedAt.filter((at) => at < TEN_MINUTES_MS)).toHaveLength(15);
    expect(clock.askedAt).toHaveLength(15);
    expect(clock.waits).toEqual(TEN_MINUTES_OF_WAITS);
    expect(run.result).toMatchObject({ status: "stopped" });
    // The long waits are said to the person, in plain words, with what was thrown each time.
    const said = JSON.stringify(run.events);
    expect(said).toContain("Asking the model failed (Error: the model broke another way, for the 15th time), so I am waiting 60 seconds and then asking again; Stop works at any time.");
    // Each was charged: nothing says it was not sent.
    expect(run.result.cost.usd).toBeGreaterThan(0.014);
  });

  it("t1131 finding 14: does not sleep on a provider that says to come back in a year, and the run waits for the person, told when", async () => {
    const lane = await fluxNodeLane(cleanups);
    const clock: SimulatedClock = simulatedClock(lane);
    const run = await clock.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { taskProcessing: ATLAS, script: [findLoans("Atlas"), ...comeBackLater(() => clock, 365 * 86_400_000)], answers: passing });

    expect(clock.askedAt).toHaveLength(1);
    expect(clock.waits).toEqual([]);
    expectWaitsForSetup(run.result, /come back in about 365 days \(after \d{4}-\d\d-\d\d \d\d:\d\d UTC\)/u);
    expect(run.result.attemptId).toBeDefined();
    const resumed = await lane.run({ resumeHandle: run.result.resumeHandle! } as FluxNodeRunRequest, { taskProcessing: ATLAS, script: [complete("Found the loans.")], answers: passing });
    expect(resumed.result).toMatchObject({ status: "achieved", attemptId: run.result.attemptId });
    expect(resumed.result.outputs).toEqual({ loans: [{ title: "Atlas of Rivers", due: "2030-01-01" }] });
  });

  it.each(PERMANENT)("asks once for %s, and waits for the person with its cause", async (_name, code, status, words) => {
    const lane = await fluxNodeLane(cleanups);
    const clock: SimulatedClock = simulatedClock(lane);
    const run = await clock.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { script: providerFailing(() => clock, code, status), answers: passing });

    expectWaitsForSetup(run.result, words);
    expect(clock.askedAt).toHaveLength(1);
    expect(clock.waits).toEqual([]);
  });

  it("keeps what was done when a key is rejected part-way, and says what it spent", async () => {
    const lane = await fluxNodeLane(cleanups);
    const clock: SimulatedClock = simulatedClock(lane);
    const run = await clock.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { script: [findLoans("Atlas"), ...providerFailing(() => clock, "llm.provider_auth_failed", 401)], answers: passing });

    expectWaitsForSetup(run.result, /model key/iu);
    expect(clock.askedAt).toHaveLength(1);
    expect(run.result.cost.calls).toBeGreaterThan(0);
    expect(run.result.cost.usd).toBeGreaterThan(0);
    expect(run.result.attemptId).toBeDefined();
  });

  it("goes on with the same attempt once the key is put right, and reads nothing again", async () => {
    const lane = await fluxNodeLane(cleanups);
    const clock: SimulatedClock = simulatedClock(lane);
    const waiting = await clock.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { taskProcessing: ATLAS, script: [findLoans("Atlas"), ...providerFailing(() => clock, "llm.provider_auth_failed", 401)], answers: passing });
    expectWaitsForSetup(waiting.result, /model key/iu);

    const resumed = await lane.run({ resumeHandle: waiting.result.resumeHandle! } as FluxNodeRunRequest, { taskProcessing: ATLAS, script: [complete("Found the loans.")], answers: passing });
    expect(resumed.result).toMatchObject({ status: "achieved", attemptId: waiting.result.attemptId });
    expect(resumed.result.outputs).toEqual({ loans: [{ title: "Atlas of Rivers", due: "2030-01-01" }] });
  });

  it("recovers from three failures and achieves", async () => {
    const lane = await fluxNodeLane(cleanups);
    const clock: SimulatedClock = simulatedClock(lane);
    const run = await clock.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { taskProcessing: ATLAS, script: [findLoans("Atlas"), ...scriptDone(() => clock, 3), complete("Found the loans.")], answers: passing });

    expect(run.result).toMatchObject({ status: "achieved", path: "explored" });
    expect(clock.waits).toEqual([1_000, 2_000, 4_000]);
  });

  it("asks again a model that timed out at once, at the same pace, and achieves", async () => {
    const lane = await fluxNodeLane(cleanups);
    const clock: SimulatedClock = simulatedClock(lane);
    const timeouts = providerFailing(() => clock, "llm.provider_timeout", undefined, 4);
    const run = await clock.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { taskProcessing: ATLAS, script: [findLoans("Atlas"), ...timeouts, complete("Found the loans.")], answers: passing });

    expect(run.result).toMatchObject({ status: "achieved" });
    expect(clock.waits).toEqual([1_000, 2_000, 4_000, 8_000]);
  });

  it("paces a model that answers garbage for ever, whatever loop detection does with it, and a Stop ends it", async () => {
    const lane = await fluxNodeLane(cleanups);
    const clock: SimulatedClock = simulatedClock(lane, { stopAtMs: TEN_MINUTES_MS });
    const garbage = (): JsonObject => {
      clock.asked();
      return { kind: "nothing Core knows" };
    };
    const run = await clock.run({ spec: findLoansSpec(), inputs: { title: "Atlas" } }, { script: Array.from({ length: MANY }, () => garbage), answers: passing });

    expect(run.result).toMatchObject({ status: "stopped" });
    // The first is asked again at once; every one after it waited, and no fresh round started the waits over.
    expect(clock.askedAt.length).toBeLessThanOrEqual(25);
    expect(clock.askedAt[1]).toBe(0);
    const paced = clock.waits.filter((ms) => ms === 60_000);
    expect(paced.length).toBeGreaterThanOrEqual(5);
  });
});
