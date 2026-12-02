// The port over an SDK client: each call maps to the client's, a refusal is a failed result with its sentence and code, and the
// events are the client's follow.

import assert from "node:assert/strict";
import { test } from "vitest";
import { fluxNodeRunPortOverSdk, type FluxNodeSdkClient } from "../sdk-port.ts";
import { event } from "./fake-port.ts";

function client(log: unknown[][], fail = false): FluxNodeSdkClient {
  const maybe = async <T>(value: T): Promise<T> => {
    if (fail) throw Object.assign(new Error("FluxIQ refused that."), { code: "protocol" });
    return value;
  };
  return {
    startRun: async (request) => (log.push(["startRun", request]), maybe({ runId: "run-2", name: "chat.abc" })),
    follow: (runId, after) => (log.push(["follow", runId, after]), (async function* () { yield event.step(1, "started"); })()),
    answer: async (runId, answer) => (log.push(["answer", runId, answer]), maybe(undefined)),
    stop: async (runId) => (log.push(["stop", runId]), maybe(undefined)),
    control: async (runId, action) => (log.push(["control", runId, action]), maybe(undefined)),
    getRun: async (runId) => (log.push(["getRun", runId]), maybe({ runId, name: "chat.abc", state: "running", startedAt: 1, cost: { calls: 0, tokens: 0, usd: 0 } }))
  };
}

test("each port call is the SDK client's", async () => {
  const log: unknown[][] = [];
  const port = fluxNodeRunPortOverSdk(client(log));
  assert.deepEqual(await port.start({ resumeHandle: "h".repeat(20), addBudgetUsd: 0.25 }), { ok: true, value: { runId: "run-2", name: "chat.abc" } });
  await port.answer("run-1", "ev-1", "declined", "later");
  await port.stop("run-1");
  await port.control("run-1", "take_over");
  const read = await port.read("run-1");
  assert.equal(read.ok && read.value.state, "running");
  const seen: unknown[] = [];
  for await (const item of port.events("run-1", 4)) seen.push(item);
  assert.equal(seen.length, 1);
  assert.deepEqual(log, [
    ["startRun", { resumeHandle: "h".repeat(20), addBudgetUsd: 0.25 }],
    ["answer", "run-1", { type: "person_answer", eventId: "ev-1", outcome: "declined", note: "later" }],
    ["stop", "run-1"],
    ["control", "run-1", "take_over"],
    ["getRun", "run-1"],
    ["follow", "run-1", 4]
  ]);
});

test("a refusal is a failed result with the error's sentence and code, never a throw", async () => {
  const port = fluxNodeRunPortOverSdk(client([], true));
  assert.deepEqual(await port.stop("run-1"), { ok: false, sentence: "FluxIQ refused that.", code: "protocol" });
  assert.equal((await port.start({ name: "chat.abc" })).ok, false);
});
