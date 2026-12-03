// @fluxiq-test-group real-sql
// A judge that fails, on the real service with a scripted model and the lending library (`../../library-lane.ts`) and a clock that
// moves only when the run waits (`../simulated-clock.ts`), t1131. A script that is done and throws was asked over 900 times
// in minutes (t1136): here it is asked 15 times in the first 10 minutes. What only a person can put right is asked once and
// the run waits for them, saying the cause in plain words; what may pass is waited for and the run goes on; and replies
// that cannot be used are asked for again at the same growing pace.
import { afterEach, describe, expect, it, vi } from "vitest";
import { complete } from "../../../../answer-first/tests/fake-library.ts";
import { findLoans, fluxNodeLane } from "../../library-lane.ts";
import { ATLAS, expectWaitsForSetup, judged, PERMANENT, providerFailing, scriptDone, TEN_MINUTES_MS, TEN_MINUTES_OF_WAITS } from "../failing.ts";
import { simulatedClock, type SimulatedClock } from "../simulated-clock.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

describe("a judge that fails", () => {
  it("is asked 15 times in the first 10 minutes when it only throws, each wait longer than the last, and a Stop ends it", async () => {
    const lane = await fluxNodeLane(cleanups);
    const clock: SimulatedClock = simulatedClock(lane, { stopAtMs: TEN_MINUTES_MS });
    const run = await clock.run({ spec: judged(), inputs: { title: "Atlas" } }, { taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")], judge: scriptDone(() => clock) });

    expect(clock.askedAt).toHaveLength(15);
    expect(clock.waits).toEqual(TEN_MINUTES_OF_WAITS);
    expect(run.result).toMatchObject({ status: "stopped" });
  });

  it.each(PERMANENT)("is asked once for %s, and the run waits for the person with its cause", async (_name, code, status, words) => {
    const lane = await fluxNodeLane(cleanups);
    const clock: SimulatedClock = simulatedClock(lane);
    const run = await clock.run({ spec: judged(), inputs: { title: "Atlas" } }, { taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")], judge: providerFailing(() => clock, code, status) });

    expectWaitsForSetup(run.result, words);
    expect(clock.askedAt).toHaveLength(1);
    expect(clock.waits).toEqual([]);
    // What was done is kept and paid for.
    expect(run.result.cost.calls).toBeGreaterThan(0);
  });

  it("recovers from three failures, and from three timeouts, and the run is judged", async () => {
    for (const faults of [(clock: () => SimulatedClock) => scriptDone(clock, 3), (clock: () => SimulatedClock) => providerFailing(clock, "llm.provider_timeout", undefined, 3)]) {
      const lane = await fluxNodeLane(cleanups);
      const clock: SimulatedClock = simulatedClock(lane);
      const run = await clock.run({ spec: judged(), inputs: { title: "Atlas" } }, { taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")], judge: faults(() => clock) });
      expect(run.result).toMatchObject({ status: "achieved", verdict: { by: "judge" } });
      expect(clock.waits).toEqual([1_000, 2_000, 4_000]);
    }
  });

  it("is paced when its replies can never be read: the second ask at once, then each wait longer, and a Stop ends it", async () => {
    const lane = await fluxNodeLane(cleanups);
    const clock: SimulatedClock = simulatedClock(lane, { stopAtMs: TEN_MINUTES_MS });
    const run = await clock.run({ spec: judged(), inputs: { title: "Atlas" } }, { taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found the loans.")], judge: providerFailing(() => clock, "llm.provider_malformed_response", 200) });

    expect(run.result).toMatchObject({ status: "stopped" });
    expect(clock.askedAt).toHaveLength(16);
    expect(clock.askedAt[1]).toBe(0);
    expect(clock.waits).toEqual(TEN_MINUTES_OF_WAITS);
  });
});
