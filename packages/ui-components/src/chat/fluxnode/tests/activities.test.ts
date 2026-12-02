// FluxNode events become the activity rows the chat already draws: each type maps to the row it
// names, and the step messages built from them read as they do for any other work.

import assert from "node:assert/strict";
import { test } from "vitest";
import { stepMessages } from "../../stream/index.ts";
import type { FluxNodeRunEventView } from "../../ports/index.ts";
import { fluxNodeActivities } from "../activities.ts";
import { fluxNodeAskResolved } from "../ask-resolved.ts";
import { fluxNodeDisplay } from "../display.ts";
import { fluxNodeHeld } from "../held.ts";
import { event, RESULT } from "./fake-port.ts";

const at = (seq: number) => 1_000 + seq * 1_000;
const common = (seq: number) => ({ runId: "run-1", seq, at: at(seq) });
const context = { projectId: "project-1", conversationId: "conv-1" };

test("a started step maps to the step row Core reports, keyed to its run, numbered and naming its node and Flow", () => {
  const [row] = fluxNodeActivities([event.step(1, "started")], context);
  assert.equal(row!.activityId, "run:run-1");
  assert.equal(row!.sequence, 1);
  assert.deepEqual(row!.subject, { kind: "run", id: "run-1", projectId: "project-1", flowId: "flow-1" });
  assert.equal(row!.conversationId, "conv-1");
  assert.equal(row!.at, new Date(2_000).toISOString());
  assert.deepEqual(row!.step, { index: 1, count: 1, nodeId: "step-1", label: "Open the shop" });
  assert.deepEqual(row!.detail, { kind: "step", title: "Open the shop", status: "started", ref: "step-1" });
});

test("steps are numbered by the order they first appear; a step seen again keeps its number", () => {
  const second = event.step(3, "started", "Read the list", { stepId: "step-2" });
  const rows = fluxNodeActivities([event.step(1, "started"), event.step(2, "succeeded"), second, event.step(4, "started")]);
  assert.deepEqual(rows.filter((row) => row.step !== undefined).map((row) => row.step!.index), [1, 2, 1]);
});

test("a step that did not work (failed or retrying) is the row that settles it as failed; succeeded is a bare status; skipped is a note, never already done", () => {
  const rows = fluxNodeActivities([event.step(1, "succeeded"), event.step(2, "failed"), event.step(3, "retrying", "Open the shop", { attempt: 1 }), event.step(4, "skipped")]);
  assert.equal(rows[0]!.detail, undefined);
  assert.deepEqual([rows[1]!.phase, rows[1]!.step, rows[1]!.detail?.status, rows[1]!.detail?.ref], ["repairing", undefined, "failed", "step-1"]);
  assert.equal(rows[2]!.phase, "repairing");
  assert.deepEqual([rows[3]!.detail?.kind, rows[3]!.detail?.skipped, rows[3]!.detail?.text], ["note", undefined, "Skipped, so it was not run."]);
});

test("an activity event keeps its kind, title, words, state and ref; a recovery or a card is a note; a status is a bare status", () => {
  const events: FluxNodeRunEventView[] = [
    { ...common(1), type: "activity", kind: "thought", title: "Opening the cart", detail: "The cart holds the total.", status: "succeeded" },
    { ...common(2), type: "activity", kind: "tool", title: "Clicking Add", status: "started", ref: "web.click" },
    { ...common(3), type: "activity", kind: "check", title: "Checking the rows" },
    { ...common(4), type: "activity", kind: "recovery", title: "Went round the popup" },
    { ...common(5), type: "activity", kind: "project", title: "Plan" },
    { ...common(6), type: "activity", kind: "status", title: "Waiting for the page" }
  ];
  const rows = fluxNodeActivities(events);
  assert.deepEqual(rows.map((row) => row.detail?.kind), ["thought", "tool", "check", "note", "note", undefined]);
  assert.deepEqual(rows[0]!.detail, { kind: "thought", title: "Opening the cart", text: "The cart holds the total.", status: "succeeded" });
  assert.equal(rows[1]!.detail?.ref, "web.click");
  assert.equal(rows[3]!.phase, "repairing");
  assert.equal(rows[5]!.label, "Waiting for the page");
});

test("person_needed opens a wait: an ask row with its event id as the ref, and the phase says waiting", () => {
  const [row] = fluxNodeActivities([{ ...common(1), type: "person_needed", eventId: "ev-1", need: "sign_in", reason: "Sign in to the shop, then press Continue." }]);
  assert.equal(row!.phase, "waiting_permission");
  assert.deepEqual(row!.detail, { kind: "ask", title: "Sign in to the shop, then press Continue.", text: "Sign in to the shop, then press Continue.", status: "started", ref: "ev-1" });
});

test("the answer settles that wait by the same ref and title, answered or declined", () => {
  const question = { runId: "run-1", eventId: "ev-1", reason: "Sign in." };
  const done = fluxNodeAskResolved(question, "done", { seq: 3, at: 4_000 });
  assert.equal(done.sequence, 3.5);
  assert.deepEqual([done.detail?.ref, done.detail?.title, done.detail?.status, done.detail?.resolution], ["ev-1", "Sign in.", "succeeded", "answered"]);
  const declined = fluxNodeAskResolved(question, "declined", { seq: 3, at: 4_000 });
  assert.deepEqual([declined.detail?.status, declined.detail?.resolution], ["failed", "declined"]);
});

test("cost is a bare status, the SDK callbacks draw nothing, and Take over and Hand back are status rows", () => {
  const rows = fluxNodeActivities([
    { ...common(1), type: "cost", cost: { calls: 1, tokens: 10, usd: 0.01 }, budgetUsd: 0.25 },
    { ...common(2), type: "check_needed", eventId: "ev-2" },
    { ...common(3), type: "transform_needed", eventId: "ev-3" }
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.detail, undefined);
  assert.equal(fluxNodeHeld("run-1", "paused", { seq: 3, at: 4_000 }).phase, "paused");
  assert.equal(fluxNodeHeld("run-1", "running", { seq: 3, at: 4_000 }).phase, "running");
});

test("ended is the run's last row: done, stopped, out of budget, or a wait that is not final", () => {
  const ended = (status: "achieved" | "budget_out" | "stopped" | "waiting_for_person" | "failed", more: object = {}) => fluxNodeActivities([event.ended(9, { ...RESULT, status, ...more })])[0]!;
  const done = ended("achieved");
  assert.deepEqual([done.phase, done.final, done.label], ["done", true, "Done"]);
  const stopped = ended("stopped");
  assert.deepEqual([stopped.phase, stopped.final, stopped.stopped], ["failed", true, true]);
  assert.equal(ended("budget_out", { resumeHandle: "h".repeat(20) }).final, true);
  const failed = ended("failed", { endingCode: "offline_engine_failed", endingCause: "The offline engine could not run the Flow on its recordings." });
  assert.deepEqual([failed.phase, failed.final, failed.stopped, failed.label], ["failed", true, undefined, "Failed: The offline engine could not run the Flow on its recordings."]);
  const waiting = ended("waiting_for_person", { waitingFor: "Sign in first.", resumeHandle: "h".repeat(20) });
  assert.deepEqual([waiting.phase, waiting.final, waiting.label], ["waiting_permission", undefined, "Sign in first."]);
});

test("the paced display follows the newest row: working, waiting on the person, done or failed", () => {
  const display = (rows: ReturnType<typeof fluxNodeActivities>) => fluxNodeDisplay(rows[rows.length - 1]);
  assert.equal(fluxNodeDisplay(undefined), null);
  const working = display(fluxNodeActivities([event.step(1, "started")]));
  assert.deepEqual([working?.working, working?.outcome], [true, null]);
  assert.equal(display(fluxNodeActivities([{ ...common(1), type: "person_needed", eventId: "e", need: "confirm", reason: "Allow?" }]))?.outcome, "waiting");
  assert.equal(display(fluxNodeActivities([event.ended(2)]))?.outcome, "done");
  assert.equal(display(fluxNodeActivities([event.ended(2, { ...RESULT, status: "stopped" })]))?.outcome, "failed");
});

test("the step messages the chat builds from a run's rows read as any other work's: one message and card per step, settled by what follows", () => {
  const rows = fluxNodeActivities([
    event.step(1, "started"),
    event.step(2, "succeeded"),
    event.step(3, "started", "Read the list", { stepId: "step-2" }),
    event.step(4, "failed", "Read the list", { stepId: "step-2" }),
    event.step(5, "started", "Read the list", { stepId: "step-2" }),
    event.step(6, "succeeded", "Read the list", { stepId: "step-2" }),
    event.ended(7)
  ]);
  const messages = stepMessages(rows, 100);
  assert.deepEqual(messages.map((message) => message.title), ["Step 1: Open the shop", "Step 2: Read the list"]);
  assert.deepEqual(messages.map((message) => message.actions.at(-1)?.outcome), ["done", "done"]);
});

test("a step the run ends on failing is failed on its card", () => {
  const rows = fluxNodeActivities([event.step(1, "started"), event.ended(2, { ...RESULT, status: "stopped" })]);
  assert.deepEqual(stepMessages(rows, 100).map((message) => message.actions.at(-1)?.outcome), ["failed"]);
});
