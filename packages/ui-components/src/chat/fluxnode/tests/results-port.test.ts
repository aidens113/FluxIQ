// Carry on through the FluxNode port: the secret inputs a person gave go to the port's start and nowhere else, a refused
// one reads the run again, and an attempt carried on is told once.

import assert from "node:assert/strict";
import { test } from "vitest";
import { createFakeChatResultsPort } from "../../../testing/index.ts";
import type { ChatTaskOutcome, FluxNodeRunResultView } from "../../ports/index.ts";
import { createFluxNodeFollower } from "../follower.ts";
import { createFluxNodeResultsPort } from "../results-port.ts";
import { event, fakePort, RESULT, settle } from "./fake-port.ts";

const SECRET = "hunter22-secret";
const HANDLE = "h".repeat(24);
const WAITING: FluxNodeRunResultView = { ...RESULT, status: "waiting_for_person", waitingFor: "Sign in.", waitingReason: "person", resumeHandle: HANDLE, attemptId: "attempt-1", verdict: { label: "unverified" } };
const NEEDS: FluxNodeRunResultView = { ...WAITING, waitingFor: "Give them again.", secretInputsNeeded: [{ name: "code", takes: "text" }] };
const query = { projectId: "project-1", attemptId: "attempt-1", addUsd: 0 };

async function followed(result: FluxNodeRunResultView, base?: ChatTaskOutcome[]) {
  const port = fakePort();
  const changes: string[] = [];
  const follower = createFluxNodeFollower({ port, where: () => ({ projectId: "project-1" }), onChange: (change) => changes.push(change), retryMs: 1 });
  const results = createFluxNodeResultsPort(follower, port, base === undefined ? undefined : createFakeChatResultsPort({ threads: [{ conversationId: "c1", outcomes: base }] }));
  follower.follow({ runId: "run-1", name: "chat.abc" });
  port.push("run-1", event.ended(1, result));
  await settle();
  const read = async (): Promise<readonly ChatTaskOutcome[]> => {
    const thread = await results.readThread({ projectId: "project-1", conversationId: "c1" });
    return thread.ok ? thread.value.outcomes : [];
  };
  return { port, follower, results, changes, read };
}

test("the secrets go to the port's start, and nothing the chat keeps of the run holds them", async () => {
  const { port, follower, results, read } = await followed(NEEDS);
  assert.deepEqual((await read())[0]?.secretInputsNeeded, [{ name: "code", takes: "text" }]);
  const answer = await results.addBudgetAndCarryOn!({ ...query, secretInputs: { code: SECRET } });
  assert.equal(answer.ok, true);
  assert.deepEqual(port.calls.filter(([name]) => name === "start"), [["start", { resumeHandle: HANDLE, secretInputs: { code: SECRET } }]]);
  assert.ok(!JSON.stringify([answer, follower.outcomes(), follower.activities(), await read()]).includes(SECRET));
  // While it goes on, its earlier ending asks for nothing and offers nothing to carry on.
  const [earlier] = await read();
  assert.deepEqual([earlier?.secretInputsNeeded, earlier?.resumeHandle], [undefined, undefined]);
  port.push("run-2", { ...event.ended(1, { ...RESULT, runId: "run-2", attemptId: "attempt-1" }) });
  await settle();
  assert.deepEqual((await read()).map((outcome) => [outcome.attempt.attemptId, outcome.attempt.status]), [["attempt-1", "achieved"]]);
});

test("a run that ended before Core restarted is read again when its Carry on is refused, and then asks for its secrets", async () => {
  const { port, results, changes, read } = await followed(WAITING);
  assert.equal((await read())[0]?.secretInputsNeeded, undefined);
  port.fail.add("start");
  port.state = { runId: "run-1", name: "chat.abc", state: "waiting_for_person", startedAt: 1, cost: RESULT.cost, result: NEEDS };
  const before = changes.length;
  assert.deepEqual(await results.addBudgetAndCarryOn!(query), { ok: false, sentence: "no" });
  assert.deepEqual(changes.slice(before), ["outcome"]);
  const [outcome] = await read();
  assert.deepEqual([outcome?.secretInputsNeeded, outcome?.waitingWords], [[{ name: "code", takes: "text" }], "Give them again."]);
});

test("a refused Carry on with secrets is told in the port's words, and its run keeps asking", async () => {
  const { port, results, read } = await followed(NEEDS);
  port.fail.add("start");
  port.state = { runId: "run-1", name: "chat.abc", state: "waiting_for_person", startedAt: 1, cost: RESULT.cost, result: NEEDS };
  const refused = await results.addBudgetAndCarryOn!({ ...query, secretInputs: { code: SECRET } });
  assert.deepEqual(refused, { ok: false, sentence: "no" });
  assert.deepEqual((await read())[0]?.secretInputsNeeded, [{ name: "code", takes: "text" }]);
  assert.ok(!JSON.stringify(await read()).includes(SECRET));
});

test("an attempt the client's own record tells of too is told once, by whichever is newer", async () => {
  const { read, follower } = await followed(NEEDS);
  const own = follower.outcomes()[0]!;
  const same = await followed(NEEDS, [{ attempt: { ...own.attempt } }]);
  assert.deepEqual((await same.read()).map((outcome) => outcome.secretInputsNeeded?.length), [1]);
  const { endedAtMs: _ended, ...going } = own.attempt;
  const newer = await followed(NEEDS, [{ attempt: { ...going, status: "working" } as ChatTaskOutcome["attempt"] }]);
  assert.deepEqual((await newer.read()).map((outcome) => outcome.attempt.status), ["working"]);
  assert.equal((await read()).length, 1);
});

test("run again on a followed chat task starts the FluxNode's own name (chat.<hex>), never a task's id", async () => {
  const { port, follower, results } = await followed(RESULT);
  // The followed run's attempt is keyed by the name Core gave the FluxNode, so that is what the press carries.
  assert.equal(follower.outcomes()[0]?.attempt.taskId, "chat.abc");
  const answer = await results.runAgain({ projectId: "project-1", taskId: "chat.abc" });
  assert.equal(answer.ok, true);
  assert.deepEqual(port.calls.filter(([name]) => name === "start"), [["start", { name: "chat.abc" }]]);
  // A task id Core's own records use is not a followed run's: it is the client's own results port's to start, and this one has none.
  const own = await results.runAgain({ projectId: "project-1", taskId: `task.${"a".repeat(40)}` });
  assert.equal(own.ok, false);
  assert.equal(port.calls.filter(([name]) => name === "start").length, 1);
});
