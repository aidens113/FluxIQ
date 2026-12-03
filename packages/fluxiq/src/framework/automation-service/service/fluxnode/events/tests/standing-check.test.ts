// @fluxiq-test-group real-sql
// A check that stays on the target while a program answers it (t1131 H-5), through a whole FluxNode run on the lending
// library with a scripted model and a clock that moves only when the run waits: the program's answers are paced by the one
// wait schedule, the run goes on once the check has gone, and no question is refused for how many came before it.
import type { FluxNodeEventAnswer, FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import { afterEach, expect, it, vi } from "vitest";
import { complete, LOOK_TOOL } from "../../../answer-first/tests/fake-library.ts";
import { simulatedClock } from "../../tests/failing-model/simulated-clock.ts";
import { findLoans, findLoansSpec, fluxNodeLane } from "../../tests/library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

it("t1131 H-5: a program that answers at once while the check stands is put the question at the schedule's pace, until it has gone", async () => {
  let looksBehindTheCheck = 7;
  // The opening look meets the check, and each look after an answer finds it still there, until the last.
  const lane = await fluxNodeLane(cleanups, { fault: (call) => (call.toolId === LOOK_TOOL && (looksBehindTheCheck -= 1) >= 0 ? {
    kind: "llm_evidence_tool_execution", evidence: { ok: false, code: "needs_person" }, effectApplied: false, personNeeded: true,
    draft: { actionId: LOOK_TOOL, input: {}, effect: "observe", proposes: false }
  } : undefined) });
  const clock = simulatedClock(lane);
  const answers = (event: FluxNodeRunEvent): FluxNodeEventAnswer | undefined => (event.type === "person_needed" ? { type: "person_answer", eventId: event.eventId, outcome: "done" } : undefined);
  const run = await clock.run({ spec: findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off" } }), inputs: { title: "Atlas" } }, {
    taskProcessing: { process: { where: [{ field: "title", contains: { $input: "title", test: "Atlas" } }], columns: ["title", "due"] } },
    script: [findLoans("Atlas"), complete("Found the loans.")], answers
  });
  expect(run.result.status).toBe("achieved");
  expect(run.events.filter((event) => event.type === "person_needed")).toHaveLength(7);
  // Each wait is the schedule's, less the moment the answer took; the first question waits for nothing.
  const schedule = [1_000, 2_000, 4_000, 8_000, 16_000, 32_000];
  expect(clock.waits).toHaveLength(schedule.length);
  clock.waits.forEach((ms, at) => {
    expect(ms).toBeLessThanOrEqual(schedule[at]!);
    expect(ms).toBeGreaterThan(0);
  });
  expect(clock.waits.at(-1)).toBeGreaterThan(20_000);
});
