// A FluxNode run's result as the answer turn's outcome: rows, verdict, spend, the resume handle,
// and the setup words of a wait that is not for a person.

import assert from "node:assert/strict";
import { test } from "vitest";
import { answerModel, hasAnswerTurn } from "../../answer/index.ts";
import { fluxNodeOutcome } from "../outcome.ts";
import { outputsRows } from "../outputs-rows.ts";
import { RESULT } from "./fake-port.ts";

const HANDLE = "h".repeat(24);
const model = (outcome: ReturnType<typeof fluxNodeOutcome>) => answerModel(outcome, { reportsSpend: true, canAddBudget: true });

test("an achieved, confirmed run with a list is a confirmed rows answer with its spend and path", () => {
  const outcome = fluxNodeOutcome(RESULT, { projectId: "project-1", budgetUsd: 0.25 });
  assert.equal(outcome.attempt.status, "achieved");
  assert.deepEqual([outcome.attempt.taskId, outcome.attempt.attemptId, outcome.attempt.runId, outcome.attempt.projectId, outcome.attempt.flowId], ["chat.abc", "run-1", "run-1", "project-1", "flow-1"]);
  assert.deepEqual(outcome.attempt.spend, { calls: 4, inputTokens: 1200, outputTokens: 0, usd: 0.07, ms: 8_000 });
  assert.deepEqual(outcome.attempt.budget, { usd: 0.25 });
  assert.equal(outcome.attempt.path, "explore");
  assert.equal(outcome.result?.kind, "rows");
  assert.equal(outcome.result?.label, "confirmed");
  assert.deepEqual(outcome.result?.rows?.columns, [{ id: "name", label: "name" }, { id: "price", label: "price" }]);
  assert.equal(outcome.result?.rows?.totalRows, 2);
  assert.equal(hasAnswerTurn(outcome), true);
  assert.equal(model(outcome)?.kind, "rows");
});

test("rows come from the outputs or from the first list in them, and the dataset's row count is the total", () => {
  assert.equal(outputsRows([{ a: 1 }])?.length, 1);
  assert.equal(outputsRows({ summary: "x", items: [{ a: 1 }, { a: 2 }] })?.length, 2);
  assert.equal(outputsRows("words"), undefined);
  assert.equal(outputsRows([]), undefined);
  const outcome = fluxNodeOutcome({ ...RESULT, datasets: [{ datasetId: "ds-1", rowCount: 120 }] });
  assert.deepEqual([outcome.result?.rows?.datasetId, outcome.result?.rows?.totalRows, outcome.result?.rows?.truncated], ["ds-1", 120, true]);
});

test("a run that achieved without a confirmed verdict is finished unchecked, never ticked; a refuted one says what failed", () => {
  const unchecked = fluxNodeOutcome({ ...RESULT, verdict: { label: "unverified" } });
  assert.equal(unchecked.attempt.status, "finished_unchecked");
  assert.equal(unchecked.result?.label, "unverified");
  assert.equal(unchecked.result?.timesChecked, 0);
  const refuted = fluxNodeOutcome({ ...RESULT, status: "stopped", verdict: { label: "refuted", by: "check", reason: "The prices are missing." } });
  assert.equal(refuted.result?.checkedWhat, "The prices are missing.");
});

test("a plain value is the model's answer, and no outputs is done on the site", () => {
  assert.deepEqual(fluxNodeOutcome({ ...RESULT, outputs: "Yes, it is open." }).result?.answerText, { text: "Yes, it is open.", author: "model" });
  assert.equal(fluxNodeOutcome({ ...RESULT, outputs: undefined }).result?.kind, "done_on_site");
  assert.equal(fluxNodeOutcome({ ...RESULT, status: "stopped", outputs: undefined }).result?.kind, "partial");
});

test("a budget-out run is the one failing shape, holding the resume handle Carry on starts from; a stop is quiet and may be carried on", () => {
  const out = fluxNodeOutcome({ ...RESULT, status: "budget_out", resumeHandle: HANDLE, cost: { calls: 9, tokens: 5000, usd: 0.25 } });
  assert.equal(out.attempt.status, "budget_out");
  assert.equal(out.resumeHandle, HANDLE);
  assert.deepEqual(out.attempt.budget, { usd: 0.25 });
  assert.equal(model(out)?.kind, "budget_out");
  assert.deepEqual(model(out)?.addBudget?.addUsd, 0.25);
  const stopped = fluxNodeOutcome({ ...RESULT, status: "stopped", resumeHandle: HANDLE });
  assert.equal(stopped.attempt.status, "stopped_by_person");
  assert.equal(stopped.resumeHandle, HANDLE);
  assert.equal(model(stopped)?.kind, "stopped");
});

test("a failed run is its own ending, never a stop, and its closing words give the cause in plain words", () => {
  const cause = "The Flow's recordings could not be read, so the offline engine cannot run the Flow on them (Error).";
  const failed = fluxNodeOutcome({ ...RESULT, status: "failed", outputs: undefined, verdict: { label: "unverified" }, endingCode: "offline_engine_failed", endingCause: cause });
  assert.equal(failed.attempt.status, "failed");
  assert.deepEqual(failed.failure, { code: "offline_engine_failed", cause });
  assert.equal(failed.resumeHandle, undefined);
  assert.equal(hasAnswerTurn(failed), true);
  const said = model(failed);
  assert.equal(said?.kind, "failed");
  assert.equal(said?.headline, "I could not finish this");
  assert.equal(said?.lead, cause);
  assert.equal(said?.addBudget, undefined);
  assert.equal(said?.carryOn, undefined);
  assert.doesNotMatch(JSON.stringify(said), /Stopped|[–—]/u);
  // A stop by the person stays a stop.
  assert.equal(model(fluxNodeOutcome({ ...RESULT, status: "stopped", resumeHandle: HANDLE }))?.kind, "stopped");
});

test("a wait for a person waits on them, in the run's words, and is carried on by its handle; a wait on setup says what to set up (t1131 finding 9)", () => {
  const person = fluxNodeOutcome({ ...RESULT, status: "waiting_for_person", waitingFor: "Sign in.", waitingReason: "person", resumeHandle: HANDLE });
  assert.deepEqual([person.attempt.status, person.attempt.status === "waiting_for_person" ? person.attempt.waitingFor : undefined], ["waiting_for_person", "person_only_check"]);
  assert.equal(person.waitingWords, "Sign in.");
  assert.deepEqual([model(person)?.headline, model(person)?.lead, model(person)?.carryOn], ["Waiting for you", "Sign in.", { addUsd: 0, words: "Carry on" }]);
  const setup = fluxNodeOutcome({ ...RESULT, status: "waiting_for_person", waitingFor: "Add an AI key in FluxIQ, then carry on.", waitingReason: "setup", resumeHandle: HANDLE });
  assert.equal(setup.waitingWords, "Add an AI key in FluxIQ, then carry on.");
  assert.equal(model(setup)?.kind, "waiting");
  assert.equal(model(setup)?.headline, "It needs setting up first");
  assert.equal(model(setup)?.lead, "Add an AI key in FluxIQ, then carry on.");
  assert.equal(setup.resumeHandle, HANDLE);
});

test("a replayed path is a saved-Flow run and a repaired one is a repair", () => {
  assert.deepEqual([fluxNodeOutcome({ ...RESULT, path: "replayed" }).attempt.path, fluxNodeOutcome({ ...RESULT, path: "repaired" }).attempt.path], ["run_flow", "run_flow_then_repair"]);
  assert.deepEqual([fluxNodeOutcome({ ...RESULT, path: "replayed" }).result?.source, fluxNodeOutcome({ ...RESULT, path: "repaired" }).result?.source], ["flow", "both"]);
});
