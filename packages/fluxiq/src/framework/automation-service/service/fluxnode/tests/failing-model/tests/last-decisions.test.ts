// @fluxiq-test-group real-sql
// A model that fails once its run is in its last decisions, where the budget leaves room only for completing, and in what comes after
// them: the judge, and the offline engine's repair of a result already held. On the real service with a scripted model and the lending
// library (`../../library-lane.ts`) and a clock that moves only when the run waits (`../simulated-clock.ts`), t1131 finding 5. Every way
// from a failed ask to the next one is a wait of the one schedule or an ending, whichever decision, round or repair turn it is in.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../../../../core/index.ts";
import { AutomationStudioLlmProviderError } from "../../../../../../../runtime/models/failures/index.ts";
import { automationStudioAnswerFirstOfflineCheck, automationStudioAnswerFirstOfflineReportOf } from "../../../../answer-first/offline-engine/index.ts";
import { complete } from "../../../../answer-first/tests/fake-library.ts";
import { findLoans, findLoansSpec, fluxNodeLane } from "../../library-lane.ts";
import { ATLAS, expectWaitsForSetup, judged, MANY, passing, PERMANENT, providerFailing, scriptDone, TEN_MINUTES_MS, TEN_MINUTES_OF_WAITS, throwing } from "../failing.ts";
import { simulatedClock, type SimulatedClock } from "../simulated-clock.ts";

vi.setConfig({ testTimeout: 180_000 });

vi.mock("../../../../answer-first/offline-engine/check.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../answer-first/offline-engine/check.ts")>();
  return { ...actual, automationStudioAnswerFirstOfflineCheck: vi.fn(actual.automationStudioAnswerFirstOfflineCheck) };
});

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

type Failing = (clock: () => SimulatedClock) => (() => unknown)[];
const TWO_MINUTES_MS = 120_000;
/** The purse of these runs: six calls of what the scripted model costs. */
const SIX_CALLS_USD = 0.006;
/** Distinct reads that spend `count` calls of the purse. */
const reads = (count: number) => ["Atlas", "Birds", "Clock", "Rivers", "Coast", "Card"].slice(0, count).map((title, at) => findLoans(title, `find${at}`));
const NOTHING_SPENT = { inputTokens: 1, outputTokens: 1, totalTokens: 2, estimatedCostUsd: 0 };
/** A reply that cost nothing and cannot be read. */
const unreadable: Failing = (clock) => Array.from({ length: MANY }, () => (): never => {
  clock().asked();
  throw new AutomationStudioLlmProviderError("llm.provider_malformed_response", "unreadable", false, 200, undefined, undefined, undefined, undefined, undefined, NOTHING_SPENT);
});
/** A reply that is no decision. */
const nonsense: Failing = (clock) => Array.from({ length: MANY }, () => (): JsonObject => {
  clock().asked();
  return { kind: "nothing" };
});
const unreachable: Failing = (clock) => Array.from({ length: MANY }, () => (): never => {
  clock().asked();
  throw Object.assign(new Error("connect"), { code: "ECONNREFUSED" });
});

/** What a run that can be billed for each ask ends on: its budget. The asks are however many it could still pay for. */
const PAID: [string, Failing][] = [
  ["throws the same thing on every call", (clock) => scriptDone(clock)],
  ["throws something new on every call", (clock) => throwing(clock)],
  ["runs out of time on every call", (clock) => providerFailing(clock, "llm.provider_timeout")],
  ["sends replies that cannot be read", (clock) => providerFailing(clock, "llm.provider_malformed_response", 200)],
  ["sends replies that are no decision", nonsense]
];
/** What costs nothing however often it is asked: only a wait, a Stop or an answer ends it. */
const FREE: [string, Failing][] = [
  ["is busy (429)", (clock) => providerFailing(clock, "llm.provider_rate_limited", 429)],
  ["is down (503)", (clock) => providerFailing(clock, "llm.provider_http_error", 503)],
  ["cannot be reached", unreachable]
];
/** Asks of a free failing model in this long, at the schedule's pace. */
const PACED: [number, number][] = [[TWO_MINUTES_MS, 7], [TEN_MINUTES_MS, 15]];

/** One run on a clock stopped at `stopAtMs`. */
async function run(stopAtMs: number, given: { spec?: ReturnType<typeof findLoansSpec>; script: readonly unknown[]; failing: Failing; judge?: boolean; processing?: boolean; budgetUsd?: number }) {
  const lane = await fluxNodeLane(cleanups);
  const clock: SimulatedClock = simulatedClock(lane, { stopAtMs });
  const failing = given.failing(() => clock);
  const ran = await clock.run({ spec: given.spec ?? findLoansSpec(), inputs: { title: "Atlas" }, options: { budgetUsd: given.budgetUsd ?? SIX_CALLS_USD } }, {
    declarationUsd: 0,
    ...(given.processing || given.judge ? { taskProcessing: ATLAS } : {}),
    script: (given.judge ? given.script : [...given.script, ...failing]) as JsonObject[],
    ...(given.judge ? { judge: failing } : {}),
    answers: passing
  });
  const said = ran.events.flatMap((event) => (event.type === "activity" ? [`${JSON.stringify(event)}`] : [])).join("\n");
  return { lane, clock, ran, said };
}

/** The offline engine finds the same Flow failing the same way, whenever it is asked. */
function offlineFails(): void {
  const report = automationStudioAnswerFirstOfflineReportOf([{ recordingId: "recording.one", place: "list", route: "explore", at: 1, current: false, status: "failed", steps: [{ step: 1, status: "failed", why: "The control is gone." }] }], 0);
  vi.mocked(automationStudioAnswerFirstOfflineCheck).mockImplementation(async () => ({ kind: "ran", report, recordings: [], viewChars: undefined }));
}

/** What a run spends and holds before its Flow is repaired. */
const REACHED = [findLoans("Atlas"), complete("Found the loans.")];

/** Every wait at least as long as the one before it, up to the longest. */
function expectNeverStartedOver(waits: readonly number[]): void {
  expect(waits).toEqual(TEN_MINUTES_OF_WAITS.slice(0, waits.length));
}

describe("a model that fails in its run's last decisions", () => {
  it.each(PAID)("t1131 finding 5: in the last decisions, one that %s is asked only while the purse can pay, at the schedule's pace, and the run ends on its budget", async (_name, failing) => {
    for (const [spent, most] of [[4, 2], [5, 1]] as const) {
      const { clock, ran } = await run(TEN_MINUTES_MS, { script: reads(spent), failing });
      expect(ran.result).toMatchObject({ status: "budget_out" });
      expect(clock.askedAt.length).toBeLessThanOrEqual(most);
      expect(ran.result.cost.usd).toBeCloseTo(SIX_CALLS_USD, 9);
      expect(clock.now()).toBeLessThan(10_000);
    }
  });

  it.each(FREE)("t1131 finding 5: in the last decisions, one that %s is asked 7 times in 2 minutes and 15 in 10, and a Stop ends it", async (_name, failing) => {
    for (const [stopAtMs, asks] of PACED) {
      const { clock, ran, said } = await run(stopAtMs, { script: reads(4), failing });
      expect(clock.askedAt).toHaveLength(asks);
      expectNeverStartedOver(clock.waits);
      expect(ran.result).toMatchObject({ status: "stopped" });
      expect(said).toMatch(/Stop works at any time/u);
    }
  });

  it("t1131 finding 5: in the last decisions, an ask the purse cannot pay for is never sent or waited for, and the run ends on its budget", async () => {
    const { clock, ran } = await run(TEN_MINUTES_MS, { script: reads(6), failing: (clock) => scriptDone(clock) });
    expect(ran.result).toMatchObject({ status: "budget_out" });
    expect(clock.askedAt).toEqual([]);
    // Nothing for the calls the wrap-up answered unrun, which were paid for, nor for the ask that was never sent.
    expect(clock.waits).toEqual([]);
  });

  it.each(PERMANENT)("t1131 finding 5: in the last decisions, it is asked once for %s, and the run waits for the person, who can carry it on", async (_name, code, status, words) => {
    const { lane, clock, ran } = await run(TEN_MINUTES_MS, { processing: true, script: [findLoans("Atlas"), ...reads(3).slice(1)], failing: (clock) => providerFailing(clock, code, status) });
    expectWaitsForSetup(ran.result, words);
    expect(clock.askedAt).toHaveLength(1);
    expect(clock.waits).toEqual([]);

    const resumed = await lane.run({ resumeHandle: ran.result.resumeHandle! }, { taskProcessing: ATLAS, script: [complete("Found the loans.")], answers: passing });
    expect(resumed.result).toMatchObject({ attemptId: ran.result.attemptId });
    expect(["achieved", "budget_out"]).toContain(resumed.result.status);
  });

  it("t1131 finding 5: in the last decisions, replies that cost nothing and cannot be read are asked for again at one pace, whichever round asks", async () => {
    for (const [stopAtMs, asks] of PACED) {
      const { clock, ran } = await run(stopAtMs, { script: reads(3), failing: unreadable });
      // The first is asked for again at once, and nothing else ever is.
      expect(clock.askedAt).toHaveLength(asks + 1);
      expect(new Set(clock.askedAt).size).toBe(asks);
      expectNeverStartedOver(clock.waits);
      expect(ran.result).toMatchObject({ status: "stopped" });
    }
  });
});

describe("a model that answers for nothing in its run's last decisions", () => {
  it("t1131 finding 5: in the last decisions, a model that costs nothing and goes on calling tools, none of which runs, is asked at the schedule's pace, and a Stop ends it", async () => {
    // The scripted model charges nothing for this call id (`declarationUsd`), whatever it calls.
    const calling: Failing = (clock) => Array.from({ length: MANY }, (_each, at) => (): JsonObject => {
      clock().asked();
      return findLoans(`Title ${at}`, "declare.result-processing");
    });
    const { clock, ran } = await run(TEN_MINUTES_MS, { script: reads(5), failing: calling });
    expect(ran.result).toMatchObject({ status: "stopped" });
    // Every one of its calls is answered unrun. The first is asked for again at once, and nothing else ever is.
    expect(clock.askedAt).toHaveLength(TEN_MINUTES_OF_WAITS.length + 1);
    expect(new Set(clock.askedAt).size).toBe(TEN_MINUTES_OF_WAITS.length);
    expectNeverStartedOver(clock.waits);
  });
});

describe("a judge that fails in its run's last decisions", () => {
  it.each(PAID.slice(0, 4))("t1131 finding 5: in the last decisions, a judge that %s is asked only while the purse can pay, and the run ends on its budget", async (_name, failing) => {
    const { clock, ran } = await run(TEN_MINUTES_MS, { spec: judged(), judge: true, script: [findLoans("Atlas"), ...Array.from({ length: MANY }, (_each, at) => complete(`Found the loans, said ${at}.`))], failing });
    expect(ran.result).toMatchObject({ status: "budget_out" });
    expect(clock.askedAt.length).toBeLessThanOrEqual(4);
    expect(clock.now()).toBeLessThan(20_000);
  });

  it.each(FREE)("t1131 finding 5: in the last decisions, a judge that %s is asked 7 times in 2 minutes and 15 in 10", async (_name, failing) => {
    for (const [stopAtMs, asks] of PACED) {
      const { clock, ran } = await run(stopAtMs, { spec: judged(), judge: true, script: [findLoans("Atlas"), complete("Found the loans.")], failing });
      expect(clock.askedAt).toHaveLength(asks);
      expectNeverStartedOver(clock.waits);
      expect(ran.result).toMatchObject({ status: "stopped" });
    }
  });

  it("t1131 finding 5: in the last decisions, a saved Flow's check that gets no answer is waited for before the decisions ask, and the waits go on from its own", async () => {
    for (const failing of [(clock: () => SimulatedClock) => scriptDone(clock), (clock: () => SimulatedClock) => providerFailing(clock, "llm.provider_timeout")]) {
      const lane = await fluxNodeLane(cleanups);
      const first = await lane.run({ spec: judged(), inputs: { title: "Atlas" } }, { taskProcessing: ATLAS, script: REACHED });
      expect(first.result).toMatchObject({ status: "achieved" });
      const clock: SimulatedClock = simulatedClock(lane, { stopAtMs: TWO_MINUTES_MS });
      const model = failing(() => clock);
      const ran = await clock.run({ name: "library.find-loans", inputs: { title: "Birds" } }, { script: model, judge: model });
      expect(new Set(clock.askedAt).size).toBe(clock.askedAt.length);
      expectNeverStartedOver(clock.waits);
      expect(["stopped", "waiting_for_person"]).toContain(ran.result.status);
    }
  });
});

describe("a model that fails repairing a Flow whose result is held, its run's last decisions", () => {
  it.each(PERMANENT)("t1131 finding 5: in the last decisions, a repair is asked for once on %s, the person is told, and offline failure prevents achieved", async (_name, code, status, words) => {
    offlineFails();
    const { clock, ran, said } = await run(TEN_MINUTES_MS, { processing: true, script: REACHED, failing: (clock) => providerFailing(clock, code, status) });
    expect(ran.result).toMatchObject({ status: "budget_out" });
    expect(clock.askedAt).toHaveLength(1);
    expect(clock.waits).toEqual([]);
    expect(said).toMatch(/The Flow was not repaired/u);
    expect(said).toMatch(words);
  });

  it("t1131 finding 5: in the last decisions, a repair that throws the same thing is asked for 5 times, the person is told what was thrown, and offline failure prevents achieved", async () => {
    offlineFails();
    const { clock, ran, said } = await run(TEN_MINUTES_MS, { processing: true, budgetUsd: 1, script: REACHED, failing: (clock) => scriptDone(clock) });
    expect(ran.result).toMatchObject({ status: "budget_out" });
    expect(clock.askedAt).toHaveLength(5);
    expect(clock.waits).toEqual([1_000, 2_000, 4_000, 8_000]);
    expect(said).toMatch(/the scripted model was asked for more than its script/u);
  });

  it("t1131 finding 5: in the last decisions, an account with nothing left is asked once for a repair, and offline failure prevents achieved", async () => {
    offlineFails();
    const { clock, ran, said } = await run(TEN_MINUTES_MS, { processing: true, script: REACHED, failing: (clock) => providerFailing(clock, "llm.provider_balance_exhausted", 402) });
    expect(ran.result).toMatchObject({ status: "budget_out" });
    expect(clock.askedAt).toHaveLength(1);
    expect(said).toMatch(/no balance left/u);
  });

  it("t1131 finding 5: in the last decisions, a repair whose request is never sent is the same draft failing the same way, and offline failure prevents achieved", async () => {
    offlineFails();
    const { clock, ran, said } = await run(TEN_MINUTES_MS, { processing: true, script: REACHED, failing: (clock) => providerFailing(clock, "llm.provider_request_construction_failed") });
    expect(ran.result).toMatchObject({ status: "budget_out" });
    expect(clock.askedAt.length).toBeLessThanOrEqual(2);
    expect(ran.events.map((event) => JSON.stringify(event)).join("\n")).toMatch(/kept failing the same way/u);
    expect(said).not.toMatch(/llm\.|provider_request/u);
  });

  it.each(PAID)("t1131 finding 5: in the last decisions, a repair by a model that %s ends on the budget and does not claim achieved on failed offline proof", async (_name, failing) => {
    offlineFails();
    const { clock, ran } = await run(TEN_MINUTES_MS, { processing: true, script: REACHED, failing });
    expect(ran.result).toMatchObject({ status: "budget_out" });
    expect(clock.askedAt.length).toBeLessThanOrEqual(4);
  });

  // A Stop that finds the held result's Flow still being repaired ends the run stopped, the result as confirmed as it was (t1138,
  // `../../stopped/tests/offline-engine.test.ts`); when failed offline proof ends without a Stop, it does not claim achieved.
  it.each(FREE)("t1131 finding 5: in the last decisions, a repair by a model that %s keeps the schedule's pace from turn to turn, and a Stop leaves the result", async (_name, failing) => {
    offlineFails();
    const { clock, ran } = await run(TEN_MINUTES_MS, { processing: true, script: REACHED, failing });
    expect(ran.result).toMatchObject({ status: "stopped", verdict: { label: "confirmed" } });
    expect(clock.askedAt.length).toBeLessThanOrEqual(16);
    expectNeverStartedOver(clock.waits);
  });

  it("does not end achieved when free unreadable replies end a repair while offline proof still fails", async () => {
    offlineFails();
    const { clock, ran } = await run(TEN_MINUTES_MS, { processing: true, script: REACHED, failing: unreadable });
    expect(ran.result).toMatchObject({ status: "budget_out", verdict: { label: "unverified" } });
    expect(clock.askedAt.length).toBeLessThanOrEqual(16);
    expectNeverStartedOver(clock.waits);
  });
});
