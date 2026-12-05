// @fluxiq-test-group real-sql
// A replay whose repair or judge fails, on the real service with a scripted model and the lending library (`../../library-lane.ts`) and a clock that
// moves only when the run waits (`../simulated-clock.ts`), t1131. A script that is done and throws was asked over 900 times
// in minutes (t1136): here it is asked 5 times in 15 seconds and then waits for the person, and one that throws something new
// each time is asked 15 times in the first 10 minutes. What only a person can put right is asked once and
// the run waits for them, saying the cause in plain words; what may pass is waited for and the run goes on; and replies
// that cannot be used are asked for again at the same growing pace.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../../../core/index.ts";
import type { AutomationNodeExecutionResult } from "../../../../../nodes/index.ts";
import { complete } from "../../../../answer-first/tests/fake-library.ts";
import { findLoans, findLoansSpec, fluxNodeLane } from "../../library-lane.ts";
import { ATLAS, comeBackLater, expectWaitsForSetup, judged, passing, PERMANENT, providerFailing, scriptDone, TEN_MINUTES_MS, TEN_MINUTES_OF_WAITS, throwing } from "../failing.ts";
import { simulatedClock } from "../simulated-clock.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const BROKEN: AutomationNodeExecutionResult = { status: "failed", route: "failed", message: "No search box here", failure: { category: "target_not_found", code: "library.no_search", retryable: false } };

describe("a replay whose model fails", () => {
  /** A FluxNode with a saved Flow, ready to run again on a clock of its own. */
  async function learned(spec = findLoansSpec(), stopAtMs?: number) {
    const lane = await fluxNodeLane(cleanups);
    const first = await lane.run({ spec, inputs: { title: "Atlas" } }, { taskProcessing: ATLAS, script: [findLoans({ $input: "title" }), complete("Found the loans.")], answers: passing });
    expect(first.result).toMatchObject({ status: "achieved", path: "explored" });
    return { lane, clock: simulatedClock(lane, stopAtMs === undefined ? {} : { stopAtMs }) };
  }

  it("t1131 finding 12: asks a dead script 5 times for its repair, and waits for the person with what was thrown", async () => {
    const { lane, clock } = await learned(findLoansSpec(), TEN_MINUTES_MS);
    lane.engine.over = () => BROKEN;
    const run = await clock.run({ name: "library.find-loans", inputs: { title: "Clock" } }, { script: scriptDone(() => clock), answers: passing });

    expect(clock.askedAt).toHaveLength(5);
    expectWaitsForSetup(run.result, /Error: the scripted model was asked for more than its script/u);
  });

  it("t1131 finding 14: does not sleep on a provider that says to come back in three hours for its repair", async () => {
    const { lane, clock } = await learned();
    lane.engine.over = () => BROKEN;
    const run = await clock.run({ name: "library.find-loans", inputs: { title: "Clock" } }, { script: comeBackLater(() => clock, 3 * 3_600_000), answers: passing });

    expect(clock.askedAt).toHaveLength(1);
    expect(clock.waits).toEqual([]);
    expectWaitsForSetup(run.result, /come back in about 3 hours \(after /u);
  });

  it("asks a model that throws something new each time 15 times in the first 10 minutes of its repair, and a Stop ends it", async () => {
    const { lane, clock } = await learned(findLoansSpec(), TEN_MINUTES_MS);
    lane.engine.over = () => BROKEN;
    const run = await clock.run({ name: "library.find-loans", inputs: { title: "Clock" } }, { script: throwing(() => clock), answers: passing });

    expect(clock.askedAt).toHaveLength(15);
    expect(clock.waits).toEqual(TEN_MINUTES_OF_WAITS);
    expect(run.result).toMatchObject({ status: "stopped" });
  });

  it.each(PERMANENT)("asks once for its repair on %s, and waits for the person with its cause", async (_name, code, status, words) => {
    const { lane, clock } = await learned();
    lane.engine.over = () => BROKEN;
    const finds = lane.engineFinds.length;
    const run = await clock.run({ name: "library.find-loans", inputs: { title: "Clock" } }, { script: providerFailing(() => clock, code, status), answers: passing });

    expect(lane.engineFinds.length).toBeGreaterThan(finds);
    expectWaitsForSetup(run.result, words);
    expect(clock.askedAt).toHaveLength(1);
    expect(clock.waits).toEqual([]);
  });

  it("recovers its repair from three failures and achieves", async () => {
    const { lane, clock } = await learned();
    let broken = true;
    lane.engine.over = () => (broken ? BROKEN : undefined);
    const repaired = (): JsonObject => {
      broken = false;
      return findLoans({ $input: "title" });
    };
    const run = await clock.run({ name: "library.find-loans", inputs: { title: "Clock" } }, { script: [...scriptDone(() => clock, 3), repaired, complete("Found the loans.")], answers: passing });

    expect(run.result).toMatchObject({ status: "achieved" });
    expect(clock.waits.slice(0, 3)).toEqual([1_000, 2_000, 4_000]);
  });

  it("asks its judge again after three failures, and is judged", async () => {
    const { clock } = await learned(judged());
    const run = await clock.run({ name: "library.find-loans", inputs: { title: "Birds" } }, { judge: scriptDone(() => clock, 3) });

    expect(run.result).toMatchObject({ status: "achieved", path: "replayed", verdict: { by: "judge" } });
    expect(clock.waits).toEqual([1_000, 2_000, 4_000]);
  });

  it("waits for the person where its judge's key is rejected, having asked at most once for the check and once to go on", async () => {
    const { clock } = await learned(judged());
    const rejected = providerFailing(() => clock, "llm.provider_auth_failed", 401);
    const run = await clock.run({ name: "library.find-loans", inputs: { title: "Birds" } }, { script: rejected, judge: rejected });

    expectWaitsForSetup(run.result, /model key/iu);
    expect(clock.askedAt.length).toBeLessThanOrEqual(2);
    expect(clock.waits).toEqual([]);
  });
});
