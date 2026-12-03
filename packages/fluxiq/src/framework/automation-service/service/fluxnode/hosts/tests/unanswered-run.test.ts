// @fluxiq-test-group real-sql
// A run whose question nobody answers, on a host that others wait for (t1131 H-3), through a whole FluxNode run on the
// lending library with a scripted model: the place goes back, the run waits to be resumed with everything it did, and a
// resume carries the same attempt on. A local host keeps its place for as long as the program set.
import type { FluxNodeRunRequest } from "@fluxiq/contracts/fluxnode";
import { afterEach, expect, it, vi } from "vitest";
import { automationStudioTaskAttemptsInFlight } from "../../../answer-first/attempt-in-flight/index.ts";
import { complete, LOOK_TOOL, RENEW_CARD, runNode } from "../../../answer-first/tests/fake-library.ts";
import { FLUXNODE_PARKED } from "../../run-control/index.ts";
import { findLoans, findLoansSpec, fluxNodeLane, person } from "../../tests/library-lane.ts";

vi.setConfig({ testTimeout: 180_000 });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const ANA = person("user.ana");
const ATLAS = { process: { where: [{ field: "title", contains: { $input: "title", test: "Atlas" } }], columns: ["title", "due"] } };
const RENEW = { name: "library.renew-card", runtime: "library", goal: "Renew the card on my library account.", start: "library://account", scope: { sites: ["library.example"], acts: ["send"] }, hasCheck: false, options: { judge: "off" } };
const loans = () => findLoansSpec({ hasCheck: false, outputs: undefined, options: { judge: "off" } });

/** Every look meets a check only a person can clear, until `cleared`. */
function checked() {
  const check = { cleared: false };
  return { check, fault: (call: { toolId: string }) => (call.toolId === LOOK_TOOL && !check.cleared ? {
    kind: "llm_evidence_tool_execution" as const, evidence: { ok: false, code: "needs_person" }, effectApplied: false, personNeeded: true as const,
    draft: { actionId: LOOK_TOOL, input: {}, effect: "observe" as const, proposes: false }
  } : undefined) };
}

it("t1131 H-3: a question nobody answers gives its place back once the host's allowance is spent, however long the program's time", async () => {
  const personWaitMs = 600_000;
  const { check, fault } = checked();
  const lane = await fluxNodeLane(cleanups, { heldRunAllowanceMs: 2_500, fault });
  const run = await lane.run({ spec: loans(), inputs: { title: "Atlas" }, overrides: { deadlines: { personWaitMs } } }, { caller: ANA, taskProcessing: ATLAS, script: [] });
  expect(run.events.some((event) => event.type === "person_needed")).toBe(true);
  expect(run.result).toMatchObject({ status: "waiting_for_person", waitingReason: "person", waitingFor: FLUXNODE_PARKED, resumeHandle: expect.any(String), attemptId: expect.any(String), cost: { calls: 0 } });
  expect(automationStudioTaskAttemptsInFlight(lane.service)).toBe(0);

  check.cleared = true;
  const resumed = await lane.run({ resumeHandle: run.result.resumeHandle! } as FluxNodeRunRequest, { caller: ANA, taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found.")] });
  expect(resumed.result).toMatchObject({ status: "achieved", attemptId: run.result.attemptId });
});

it.each([["a host that others wait for", 60_000], ["a local host", undefined]])("t1131 finding 16: an exploration nobody answers ends waiting for the person when the program's time is out, on %s, asked once and carried on from there", async (_name, heldRunAllowanceMs) => {
  const { check, fault } = checked();
  const lane = await fluxNodeLane(cleanups, { ...(heldRunAllowanceMs === undefined ? {} : { heldRunAllowanceMs }), fault });
  const run = await lane.run({ spec: loans(), inputs: { title: "Atlas" }, overrides: { deadlines: { personWaitMs: 1_000 } } }, { caller: ANA, taskProcessing: ATLAS, script: [] });
  expect(run.events.filter((event) => event.type === "person_needed")).toHaveLength(1);
  expect(run.result).toMatchObject({ status: "waiting_for_person", waitingReason: "person", waitingFor: expect.stringMatching(/something only you can do/u), resumeHandle: expect.any(String), attemptId: expect.any(String), cost: { calls: 0 } });
  expect(automationStudioTaskAttemptsInFlight(lane.service)).toBe(0);

  check.cleared = true;
  const resumed = await lane.run({ resumeHandle: run.result.resumeHandle! } as FluxNodeRunRequest, { caller: ANA, taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found.")] });
  expect(resumed.result).toMatchObject({ status: "achieved", attemptId: run.result.attemptId });
});

it("t1131 finding 16: a saved Flow's run nobody answers takes no route, asks no model, and ends waiting for the person", async () => {
  const lane = await fluxNodeLane(cleanups);
  const first = await lane.run({ spec: loans(), inputs: { title: "Atlas" } }, { caller: ANA, taskProcessing: ATLAS, script: [findLoans("Atlas"), complete("Found.")] });
  expect(first.result).toMatchObject({ status: "achieved", path: "explored" });

  lane.engine.over = () => ({ status: "failed", route: "failed", message: "A check is in the way.", failure: { category: "user_intervention_required", code: "library.check", retryable: false, stage: "execution" } });
  const run = await lane.run({ spec: loans(), inputs: { title: "Birds" }, overrides: { deadlines: { personWaitMs: 1_000 } } }, { caller: ANA, taskProcessing: ATLAS, script: [] });
  expect(run.events.filter((event) => event.type === "person_needed")).toHaveLength(1);
  expect(run.result).toMatchObject({ status: "waiting_for_person", waitingReason: "person", waitingFor: expect.stringMatching(/something only you can do/u), resumeHandle: expect.any(String), cost: { calls: 0 } });

  lane.engine.over = undefined;
  const resumed = await lane.run({ resumeHandle: run.result.resumeHandle! } as FluxNodeRunRequest, { caller: ANA, taskProcessing: ATLAS, script: [findLoans("Birds"), complete("Found.")] });
  expect(resumed.result).toMatchObject({ status: "achieved", attemptId: run.result.attemptId });
});

it("t1131 finding 16: permission nobody gave is refused, never granted: the run ends waiting for it with nothing done, and a resume asks again", async () => {
  const lane = await fluxNodeLane(cleanups, { personWaitMs: 500 });
  const script = [runNode("card", RENEW_CARD, {}, ["send_or_publish"], { add: true }), complete("Renewed the card.")];
  const run = await lane.run({ spec: RENEW, context: { confirmActs: "at_start" } }, { caller: ANA, taskProcessing: null, script });
  expect(run.events.filter((event) => event.type === "person_needed")).toHaveLength(1);
  expect(run.result).toMatchObject({ status: "waiting_for_person", waitingReason: "person", waitingFor: "It needs your OK before it does something that cannot be taken back.", resumeHandle: expect.any(String), cost: { calls: 0 } });
  expect(lane.library.renewals).toEqual({});

  const unanswered = await lane.run({ resumeHandle: run.result.resumeHandle! } as FluxNodeRunRequest, { caller: ANA, taskProcessing: null, script });
  expect(unanswered.events.filter((event) => event.type === "person_needed")).toHaveLength(1);
  expect(unanswered.result).toMatchObject({ status: "waiting_for_person", cost: { calls: 0 } });
  expect(lane.library.renewals).toEqual({});

  const resumed = await lane.run({ resumeHandle: unanswered.result.resumeHandle! } as FluxNodeRunRequest, {
    caller: ANA, taskProcessing: null, script,
    answers: (event) => (event.type === "person_needed" ? { type: "person_answer", eventId: event.eventId, outcome: "done" } : undefined)
  });
  expect(resumed.events.filter((event) => event.type === "person_needed")).toHaveLength(1);
  expect(resumed.result).toMatchObject({ status: "achieved", attemptId: run.result.attemptId });
  expect(lane.library.renewals).toEqual({ card: 1 });
});

it("t1131 H-3: the question a run asks as it starts gives its place back too, and nothing was done", async () => {
  const lane = await fluxNodeLane(cleanups, { heldRunAllowanceMs: 1_500 });
  const run = await lane.run({ spec: RENEW, context: { confirmActs: "at_start" } }, { caller: ANA, taskProcessing: null, script: [runNode("card", RENEW_CARD, {}, ["send_or_publish"], { add: true }), complete("Renewed the card.")] });
  expect(run.events.filter((event) => event.type === "person_needed")).toHaveLength(1);
  expect(run.result).toMatchObject({ status: "waiting_for_person", waitingFor: FLUXNODE_PARKED, resumeHandle: expect.any(String), cost: { calls: 0 } });
  expect(lane.library.renewals).toEqual({});
});

it("t1131 H-3: a local host keeps its place for the program's time, and a Stop ends it", async () => {
  const { fault } = checked();
  const lane = await fluxNodeLane(cleanups, { fault });
  const run = await lane.begin({ spec: loans(), inputs: { title: "Atlas" }, overrides: { deadlines: { personWaitMs: 600_000 } } }, { caller: ANA, taskProcessing: ATLAS, script: [] });
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  expect(automationStudioTaskAttemptsInFlight(lane.service)).toBe(1);
  expect(await lane.fluxNodes.stop(ANA, run.runId, {})).toMatchObject({ ok: true, value: { state: "stopped" } });
  expect((await run.finish()).result.status).toBe("stopped");
});
