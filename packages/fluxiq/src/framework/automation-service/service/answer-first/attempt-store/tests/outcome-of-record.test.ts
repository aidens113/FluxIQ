// What a later attempt's proof reads: what an attempt left, by the digest the task's memory names it
// by, and that its Flow is said to be ready exactly where the task's memory decided it is proven.
import { describe, expect, it } from "vitest";
import { automationStudioTaskAttemptNoLoopsCaught, parseAutomationStudioSavedState, type AutomationStudioTaskAttempt } from "@fluxiq/contracts/automation";
import { automationStudioFlowDraftStepIsProposed } from "../../../../../../runtime/flow-authoring/draft/index.ts";
import { automationStudioAnswerFirstStepsDigest } from "../../task-memory/index.ts";
import { savedStep } from "../../tests/fake-library-engine.ts";
import { automationStudioAnswerFirstOutcomeOfRecord } from "../outcome-of-record.ts";
import type { AutomationStudioAnswerFirstAttemptRecord } from "../record.ts";

const FLOW = "flow.1";
const STEPS = [savedStep(1, "domain.library.read", {}, { label: "Read the list" }), savedStep(2, "domain.library.renew", {}, { label: "Renew" })];
const DIGEST = automationStudioAnswerFirstStepsDigest(STEPS.filter(automationStudioFlowDraftStepIsProposed));

function attempt(fields: Partial<AutomationStudioTaskAttempt> = {}): AutomationStudioTaskAttempt {
  return {
    taskId: "task.1", attemptId: "attempt.1", ordinal: 1, projectId: "project.1", flowId: FLOW, path: "explore", status: "achieved",
    spend: { calls: 1, inputTokens: 1, outputTokens: 1, usd: 0.01, ms: 10 }, budget: { usd: 5 }, liveSteps: 4,
    loopsCaught: automationStudioTaskAttemptNoLoopsCaught(), startedAtMs: 1000, endedAtMs: 2000, ...fields
  } as AutomationStudioTaskAttempt;
}

/** A row whose steps were saved as a draft. */
const SAVED = { steps: STEPS, candidateId: "candidate.1" };
const RESULT = (attemptId: string) => ({ attemptId, kind: "done_on_site", label: "confirmed", timesChecked: 1, source: "exploration", acts: [{ id: "act.1", what: "Renewed", where: "On the site", classes: ["modify_existing"], state: "landed" }] });

function outcomeOf(fields: Partial<AutomationStudioTaskAttempt> | { endedAtMs: undefined; status: "working" }, record: { steps?: typeof STEPS; candidateId?: string; draftKept?: "not_assembled" | "not_saved"; replay?: unknown; provenWhole?: boolean } = { steps: STEPS, candidateId: "candidate.1" }) {
  const row = attempt(fields as Partial<AutomationStudioTaskAttempt>);
  // A row still going has no ending time: `endedAtMs: undefined` in the fields takes it off.
  if ("endedAtMs" in fields && fields.endedAtMs === undefined) delete (row as { endedAtMs?: number }).endedAtMs;
  const result = { ...RESULT(row.attemptId), source: row.path === "explore" ? "exploration" : "flow" };
  const kept: unknown = { attempt: row, result, ...record };
  return automationStudioAnswerFirstOutcomeOfRecord([kept as AutomationStudioAnswerFirstAttemptRecord], 0, FLOW);
}

describe("what an attempt left", () => {
  it("names saved steps by the digest of what the Flow holds, and the chip reads through the contract", () => {
    const { saved } = outcomeOf({});
    expect(saved).toEqual({ state: "partly_works", trust: "unproven", flowId: FLOW, savedAtMs: 2000, stepsDigest: DIGEST });
    expect(parseAutomationStudioSavedState(saved).ok).toBe(true);
  });

  it("says ready where the task's memory decided the Flow is proven, with what it ran named", () => {
    expect(outcomeOf({ path: "run_flow" }, { ...SAVED, provenWhole: true }).saved).toEqual({ state: "ready", trust: "provisional", flowId: FLOW, savedAtMs: 2000, lastWorkedAtMs: 2000, stepsDigest: DIGEST });
    // Whatever the attempt sent or how it went: a proven Flow's replay that pressed nothing is the Flow's, and a judge that did not answer takes no proof away.
    expect(outcomeOf({ path: "run_flow", liveSteps: 0 }, { ...SAVED, provenWhole: true }).saved).toMatchObject({ state: "ready" });
    const repaired = outcomeOf({ path: "run_flow_then_repair" }, { ...SAVED, provenWhole: true }).saved;
    expect(repaired).toMatchObject({ state: "ready" });
    expect(repaired).not.toHaveProperty("repaired");
  });

  it("does not say ready of a whole run the memory decided proves nothing, though it was achieved and sent something", () => {
    expect(outcomeOf({ path: "run_flow" }, { ...SAVED, provenWhole: false }).saved).toEqual({ state: "partly_works", trust: "unproven", flowId: FLOW, savedAtMs: 2000, stepsDigest: DIGEST });
  });

  it("does not say ready where nothing was decided", () => {
    for (const path of ["run_flow", "run_flow_then_repair", "run_flow_then_explore"] as const) expect(outcomeOf({ path }).saved).toMatchObject({ state: "partly_works", trust: "unproven" });
  });

  it("says when a proven Flow last worked, and not when an attempt at it was stopped", () => {
    const row = (fields: Partial<AutomationStudioTaskAttempt>, provenWhole: boolean): AutomationStudioAnswerFirstAttemptRecord => ({ attempt: attempt({ path: "run_flow", ...fields }), tried: { version: 1, tried: [], approaches: 0 }, ...SAVED, provenWhole });
    const worked = row({ attemptId: "attempt.1", endedAtMs: 2000 }, true);
    const otherTask = row({ taskId: "task.2", attemptId: "attempt.2", startedAtMs: 2500, endedAtMs: 2600 }, true);
    const stopped = row({ attemptId: "attempt.3", status: "stopped_by_person", startedAtMs: 3000, endedAtMs: 4000 }, true);
    expect(automationStudioAnswerFirstOutcomeOfRecord([worked, otherTask, stopped], 2, FLOW).saved).toMatchObject({ state: "ready", savedAtMs: 4000, lastWorkedAtMs: 2000 });
  });

  it("says the saved steps ran and were repaired only of a run of them whose stopping step was repaired (t878)", () => {
    expect(outcomeOf({ path: "run_flow_then_repair" }).saved).toEqual({ state: "partly_works", trust: "unproven", flowId: FLOW, savedAtMs: 2000, repaired: true, stepsDigest: DIGEST });
    for (const path of ["explore", "run_flow_then_explore"] as const) expect(outcomeOf({ path }).saved).not.toHaveProperty("repaired");
    expect(outcomeOf({ path: "run_flow" }).saved).not.toHaveProperty("repaired");
  });

  it("names a step that did something lasting and is out of the saved Flow, and only such a step", () => {
    const pressed = savedStep(3, "domain.library.save", {}, { consequences: ["create_new"], label: "Save: Round pine dining table", disposition: "dropped" });
    const looked = savedStep(4, "domain.library.read", {}, { label: "Look at the list", disposition: "dropped" });
    const row = { ...pressed, acts: ["create_new"] };
    const { saved } = outcomeOf({}, { steps: [...STEPS, row, looked], candidateId: "candidate.1" });
    expect(saved).toEqual({ state: "partly_works", trust: "unproven", flowId: FLOW, savedAtMs: 2000, stepsDigest: DIGEST, leftOut: ["Save: Round pine dining table"] });
    expect(parseAutomationStudioSavedState(saved).ok).toBe(true);
    expect(outcomeOf({}).saved).not.toHaveProperty("leftOut");
  });

  it("holds no digest for what was not saved as steps", () => {
    expect(outcomeOf({}, { steps: STEPS }).saved).toEqual({ state: "notes_only", trust: "unproven", savedAtMs: 2000 });
    expect(outcomeOf({}, {}).saved).toBeUndefined();
  });

  it("reads an attempt waiting for the person, with steps and no draft yet, as waiting and never as a failed save", () => {
    const waiting = { status: "waiting_for_person", waitingFor: "stuck_in_a_loop", endedAtMs: undefined } as unknown as Partial<AutomationStudioTaskAttempt>;
    expect(outcomeOf(waiting, { steps: STEPS }).saved).toEqual({ state: "notes_only", trust: "unproven", savedAtMs: 1000, why: "still_waiting" });
    // Started from an earlier attempt's saved steps: they are still kept, and the line says so.
    const from = { startedFrom: { route: "use", attemptId: "attempt.0", stepsDigest: DIGEST } } as Partial<AutomationStudioTaskAttempt>;
    const resumed = outcomeOf({ ...waiting, ...from }, { steps: STEPS }).saved;
    expect(resumed).toEqual({ state: "notes_only", trust: "unproven", savedAtMs: 1000, why: "still_waiting", earlierKept: true });
    expect(parseAutomationStudioSavedState(resumed).ok).toBe(true);
    expect(outcomeOf({ status: "working", endedAtMs: undefined }, { steps: STEPS }).saved).toMatchObject({ why: "still_waiting" });
  });

  it("says why an ended attempt kept notes only, where the record knows", () => {
    for (const draftKept of ["not_assembled", "not_saved"] as const) expect(outcomeOf({}, { steps: STEPS, draftKept }).saved).toMatchObject({ state: "notes_only", why: draftKept });
  });

  it("carries what a later attempt began from, through the attempt's own parse", () => {
    const startedFrom = { route: "use" as const, attemptId: "attempt.0", stepsDigest: DIGEST };
    expect(outcomeOf({ startedFrom }).attempt.startedFrom).toEqual(startedFrom);
    expect(outcomeOf({}).attempt.startedFrom).toBeUndefined();
  });
});

// t897: why a replay was judged lived only in memory, so no run could say it (dining, `run-mwb81x8q-432e8389`).
describe("how a replay of the saved Flow was checked", () => {
  it("is on the outcome as the row keeps it: stood on its record, or judged for a named deviation", () => {
    expect(outcomeOf({ path: "run_flow" }, { steps: STEPS, candidateId: "candidate.1", replay: { stood: true } }).replay).toEqual({ stood: true });
    expect(outcomeOf({ path: "run_flow" }, { steps: STEPS, candidateId: "candidate.1", replay: { stood: false, deviation: "step_routed" } }).replay).toEqual({ stood: false, deviation: "step_routed" });
  });

  it("is absent where the attempt closed no replay", () => {
    expect(outcomeOf({}).replay).toBeUndefined();
  });
});
