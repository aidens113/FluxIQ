// The follower reads a run's events from the port and turns them into rows, a question and an outcome;
// the presses (Stop, Take over, Hand back, the answer) go through the port; Run again and Carry on start
// runs through it, and a stream that drops is read and followed again.

import assert from "node:assert/strict";
import { test } from "vitest";
import type { ChatTaskOutcome } from "../../ports/index.ts";
import { createFluxNodeFollower, type FluxNodeChange } from "../follower.ts";
import { createFluxNodeResultsPort } from "../results-port.ts";
import { routeRunPort } from "../run-port.ts";
import { event, fakePort, RESULT, settle, type FakePort } from "./fake-port.ts";

const HANDLE = "h".repeat(24);

function following(port: FakePort = fakePort()) {
  const changes: FluxNodeChange[] = [];
  const follower = createFluxNodeFollower({ port, where: () => ({ projectId: "project-1", conversationId: "conv-1" }), onChange: (change) => changes.push(change), retryMs: 0 });
  return { port, follower, changes };
}

test("a followed run's events become rows as they come, and its ending is an outcome", async () => {
  const { port, follower, changes } = following();
  follower.follow({ runId: "run-1", name: "chat.abc" });
  assert.equal(follower.owns("run-1"), true);
  assert.equal(follower.owns("run-9"), false);
  port.push("run-1", event.step(1, "started"));
  await settle();
  assert.deepEqual(follower.activities().map((row) => [row.activityId, row.sequence, row.conversationId]), [["run:run-1", 1, "conv-1"]]);
  assert.equal(follower.outcomes().length, 0);
  port.push("run-1", event.ended(2));
  port.end("run-1");
  await settle();
  assert.equal(follower.outcomes().length, 1);
  assert.equal(follower.outcomes()[0]!.attempt.status, "achieved");
  assert.equal(changes.at(-1), "outcome");
  assert.deepEqual(port.calls.filter(([name]) => name === "events"), [["events", "run-1", undefined]]);
  follower.dispose();
});

test("a person_needed event is a question until it is answered, and the answer goes through the port and settles the card", async () => {
  const { port, follower } = following();
  follower.follow({ runId: "run-1" });
  port.push("run-1", { runId: "run-1", seq: 1, at: 2_000, type: "person_needed", eventId: "ev-1", need: "sign_in", reason: "Sign in, then press Continue." });
  await settle();
  const question = follower.question();
  assert.deepEqual(question, { runId: "run-1", eventId: "ev-1", need: "sign_in", reason: "Sign in, then press Continue." });
  const reply = await follower.answer(question!, "done");
  assert.equal(reply.ok, true);
  assert.deepEqual(port.calls.find(([name]) => name === "answer"), ["answer", "run-1", "ev-1", "done", undefined]);
  assert.equal(follower.question(), null);
  const settled = follower.activities().at(-1)!;
  assert.deepEqual([settled.detail?.ref, settled.detail?.status, settled.detail?.resolution], ["ev-1", "succeeded", "answered"]);
  follower.dispose();
});

test("a failed answer leaves the question waiting", async () => {
  const { port, follower } = following();
  port.fail.add("answer");
  follower.follow({ runId: "run-1" });
  port.push("run-1", { runId: "run-1", seq: 1, at: 2_000, type: "person_needed", eventId: "ev-1", need: "confirm", reason: "Allow?" });
  await settle();
  const reply = await follower.answer(follower.question()!, "declined");
  assert.equal(reply.ok, false);
  assert.notEqual(follower.question(), null);
  follower.dispose();
});

test("Stop, Take over and Hand back for a followed run go through the port by its id; any other run goes where it went", async () => {
  const { port, follower } = following();
  follower.follow({ runId: "run-1" });
  const own: string[] = [];
  const runs = routeRunPort({
    stop: async (target) => (own.push(`stop:${target.runId}`), { ok: true, value: {} }),
    takeOver: async (target) => (own.push(`take:${target.runId}`), { ok: true, value: undefined }),
    handBack: async (target) => (own.push(`hand:${target.runId}`), { ok: true, value: undefined })
  }, follower);
  const stopped = await runs.stop({ projectId: "project-1", runId: "run-1" });
  assert.deepEqual(stopped, { ok: true, value: { cancellationRequested: true } });
  await runs.takeOver({ projectId: "project-1", runId: "run-1" });
  assert.equal(follower.activities().at(-1)!.phase, "paused");
  await runs.handBack({ projectId: "project-1", runId: "run-1" });
  assert.equal(follower.activities().at(-1)!.phase, "running");
  await runs.stop({ projectId: "project-1", runId: "other" });
  await runs.stop({ projectId: "project-1", flowId: "flow-1" });
  assert.deepEqual(port.calls.filter(([name]) => name !== "events"), [["stop", "run-1"], ["control", "run-1", "take_over"], ["control", "run-1", "hand_back"]]);
  assert.deepEqual(own, ["stop:other", "stop:undefined"]);
  follower.dispose();
});

test("a stream that closes before the run ended is read, and a run still running is followed again from its last event", async () => {
  const { port, follower } = following();
  follower.follow({ runId: "run-1" });
  port.push("run-1", event.step(1, "started"));
  await settle();
  port.state = { runId: "run-1", name: "chat.abc", state: "running", startedAt: 1_000, cost: { calls: 0, tokens: 0, usd: 0 } };
  port.end("run-1");
  await settle();
  await settle();
  const events = port.calls.filter(([name]) => name === "events");
  assert.ok(events.length >= 2, "followed again");
  assert.equal(events[1]![2], 1, "from the last event it had");
  follower.dispose();
});

test("a stream that closes after the run ended without its ended event takes the ending from the run's state", async () => {
  const { port, follower } = following();
  follower.follow({ runId: "run-1" });
  port.state = { runId: "run-1", name: "chat.abc", state: "achieved", startedAt: 1_000, cost: RESULT.cost, result: RESULT };
  port.end("run-1");
  await settle();
  await settle();
  assert.equal(follower.outcomes()[0]?.attempt.status, "achieved");
  follower.dispose();
});

test("Run again starts the FluxNode by its name and follows the new run; Carry on starts from the resume handle with the budget to add", async () => {
  const { port, follower } = following();
  follower.follow({ runId: "run-1", name: "chat.abc" });
  port.push("run-1", event.ended(1, { ...RESULT, status: "budget_out", resumeHandle: HANDLE, cost: { calls: 5, tokens: 100, usd: 0.25 } }));
  await settle();
  const results = createFluxNodeResultsPort(follower, port, undefined);
  const thread = await results.readThread({ projectId: "project-1", conversationId: "conv-1" });
  assert.equal(thread.ok && thread.value.outcomes.length, 1);
  const again = await results.runAgain({ projectId: "project-1", taskId: "chat.abc" });
  assert.deepEqual(again, { ok: true, value: { attemptId: "run-2" } });
  assert.deepEqual(port.calls.find(([name]) => name === "start"), ["start", { name: "chat.abc" }]);
  assert.equal(follower.owns("run-2"), true);
  const carried = await results.addBudgetAndCarryOn!({ projectId: "project-1", attemptId: "run-1", addUsd: 0.25 });
  assert.deepEqual(carried, { ok: true, value: { attemptId: "run-3", budgetUsd: 0.5 } });
  assert.deepEqual(port.calls.filter(([name]) => name === "start")[1], ["start", { resumeHandle: HANDLE, addBudgetUsd: 0.25 }]);
  follower.dispose();
});

test("Carry on without a budget to add sends none, and an outcome with no handle is refused; the client's own results answer for its own attempts", async () => {
  const { port, follower } = following();
  follower.follow({ runId: "run-1", name: "chat.abc" });
  port.push("run-1", event.ended(1, { ...RESULT, status: "stopped", resumeHandle: HANDLE }));
  port.push("run-9", event.ended(1, { ...RESULT, runId: "run-9", status: "achieved" }));
  follower.follow({ runId: "run-9", name: "chat.def" });
  await settle();
  const calls: string[] = [];
  const base = {
    readThread: async () => ({ ok: true as const, value: { outcomes: [{ attempt: { attemptId: "core-1" } } as unknown as ChatTaskOutcome] } }),
    readAttempt: async () => ({ ok: false as const, sentence: "x" }),
    exportRows: async () => ({ ok: false as const, sentence: "x" }),
    runAgain: async (query: { taskId: string }) => (calls.push(`again:${query.taskId}`), { ok: true as const, value: { attemptId: "core-2" } }),
    addBudgetAndCarryOn: async (query: { attemptId: string }) => (calls.push(`carry:${query.attemptId}`), { ok: true as const, value: { attemptId: query.attemptId, budgetUsd: 1 } })
  };
  const results = createFluxNodeResultsPort(follower, port, base);
  const thread = await results.readThread({ projectId: "project-1", conversationId: "conv-1" });
  assert.deepEqual(thread.ok && thread.value.outcomes.map((outcome) => outcome.attempt.attemptId), ["core-1", "run-1", "run-9"]);
  await results.addBudgetAndCarryOn!({ projectId: "project-1", attemptId: "run-1", addUsd: 0 });
  assert.deepEqual(port.calls.find(([name]) => name === "start"), ["start", { resumeHandle: HANDLE }]);
  const none = await results.addBudgetAndCarryOn!({ projectId: "project-1", attemptId: "run-9", addUsd: 0.1 });
  assert.equal(none.ok, false);
  await results.runAgain({ projectId: "project-1", taskId: "core-task" });
  await results.addBudgetAndCarryOn!({ projectId: "project-1", attemptId: "core-1", addUsd: 1 });
  assert.deepEqual(calls, ["again:core-task", "carry:core-1"]);
  follower.dispose();
});
