// @fluxiq-test-group real-sql
// A run stopped while the offline engine runs after its draft (t1138): it keeps its attempt, its steps, its recording and its
// real cost, and its words are a stop's; a person's can be carried on to its result.
import { afterEach, describe, expect, it, vi } from "vitest";
import { kioskSpec, KIOSK_OWNER } from "../../../../../../tests/kiosk-fluxnode-lane.ts";
import { automationStudioFlowRecordingsOf } from "../../../../flow-recordings/index.ts";
import { attemptOf, expectCost, offlineSaid, PERSON, stopAsEngineStarts, stopping, told } from "./stopping-lane.ts";
import { BOUGHT, BUY_FERRY, PAST } from "./ticket-decisions.ts";

vi.setConfig({ testTimeout: 300_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

describe("a run stopped while the offline engine runs after its draft", () => {
  it("by a person: keeps its attempt, its steps and its real cost, says it was stopped, and can be carried on to its result", async () => {
    const stop = await stopping(cleanups, PERSON);
    stopAsEngineStarts(stop);
    const run = await stop.run({ spec: kioskSpec() }, { script: [...BUY_FERRY, ...PAST] });
    expect(stop.pressed()).toBe(true);
    expectCost(run, "stopped");
    expect(run.result.resumeHandle).toBeDefined();
    expect(run.result).toMatchObject({ path: "explored", verdict: { label: "confirmed", by: "judge" }, offline: { ran: false, note: "You stopped the task while the Flow was being checked against its recordings, so that check did not finish." } });
    expect(offlineSaid(run.events).at(-1)).toMatch(/You stopped the task/u);
    const row = await attemptOf(stop.lane, run);
    expect(row?.attempt).toMatchObject({ status: "stopped_by_person", liveSteps: 4, simulation: { verdict: "not_run", flags: 0 } });
    expect(row?.steps?.length).toBeGreaterThanOrEqual(3);
    expect(row?.result).toMatchObject({ label: "confirmed", missingWhat: "This was confirmed, and you stopped the task before it had finished." });
    const kept = await automationStudioFlowRecordingsOf(stop.lane.fluxiq.programs.automationStudio).list(run.result.projectId!, run.result.flowId);
    expect(kept.map((each) => [each.attemptId, each.way, each.operations.length])).toEqual([[run.result.attemptId, "part", 3]]);

    vi.restoreAllMocks();
    const last = await stop.run({ resumeHandle: run.result.resumeHandle }, { script: [BOUGHT] });
    expect(last.result, told(last)).toMatchObject({ status: "achieved", attemptId: run.result.attemptId, offline: { ran: true, verdict: "passed", passed: 1, failed: 0 } });
    // The attempt's whole cost: what it had spent when it was stopped, and what finishing it took.
    expect(last.result.cost.calls).toBe(run.asked.length + last.asked.length);
    // Nothing it had done was done again.
    expect(stop.lane.client.performed()).toHaveLength(3);
  });

  it("by its program: the same, and nothing to carry on", async () => {
    const stop = await stopping(cleanups, KIOSK_OWNER);
    stopAsEngineStarts(stop);
    const run = await stop.run({ spec: kioskSpec() }, { script: [...BUY_FERRY, ...PAST] });
    expect(stop.pressed()).toBe(true);
    expectCost(run, "stopped");
    expect(run.result.resumeHandle).toBeUndefined();
    expect((await attemptOf(stop.lane, run))?.attempt).toMatchObject({ status: "stopped_by_person", liveSteps: 4 });
  });
});
