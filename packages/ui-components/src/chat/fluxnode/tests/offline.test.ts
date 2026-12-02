// The offline engine in the chat: its events are rows, the view model says live or offline while the engine works,
// and the answer says what it found, or why it did not run.

import assert from "node:assert/strict";
import { test } from "vitest";
import { answerModel } from "../../answer/index.ts";
import type { FluxNodeRunEventView } from "../../ports/index.ts";
import { stepMessages } from "../../stream/index.ts";
import { fluxNodeActivities } from "../activities.ts";
import { fluxNodeMode } from "../mode.ts";
import { fluxNodeOutcome } from "../outcome.ts";
import { createFluxNodeFollower } from "../follower.ts";
import { event, fakePort, RESULT, settle } from "./fake-port.ts";

const common = (seq: number) => ({ runId: "run-1", seq, at: 1_000 + seq * 1_000 });
const started: FluxNodeRunEventView = { ...common(1), type: "offline", phase: "started", scope: "after_draft" };
const ended: FluxNodeRunEventView = { ...common(2), type: "offline", phase: "ended", scope: "after_draft", outcome: { passed: 3, failed: 0, notCovered: 1, verdict: "Every recording passed" } };

test("an offline event is an offline row: started, then its verdict with the counts", () => {
  const [begin, end] = fluxNodeActivities([started, ended]);
  assert.deepEqual([begin!.detail?.kind, begin!.detail?.status, begin!.detail?.offline?.phase], ["offline", "started", "started"]);
  assert.deepEqual([end!.detail?.title, end!.detail?.status, end!.detail?.text], ["Every recording passed", "succeeded", "3 passed, 0 failed, 1 not covered."]);
  assert.deepEqual(end!.detail?.offline?.outcome, { passed: 3, failed: 0, notCovered: 1, verdict: "Every recording passed" });
  const failed = fluxNodeActivities([{ ...ended, outcome: { passed: 1, failed: 2, notCovered: 0, verdict: "Two recordings failed" } } as FluxNodeRunEventView])[0]!;
  assert.equal(failed.detail?.status, "failed");
});

test("a pass that did not run says why, in its note", () => {
  const [row] = fluxNodeActivities([{ ...common(1), type: "offline", phase: "ended", scope: "tool", note: "There was nothing to run it on." }]);
  assert.equal(row!.detail?.text, "There was nothing to run it on.");
  assert.equal(row!.detail?.offline?.note, "There was nothing to run it on.");
});

test("the chat's stream tells the offline row as a note", () => {
  const messages = stepMessages(fluxNodeActivities([started, ended]), 100);
  assert.ok(messages.some((message) => message.title === "Every recording passed" && message.kind === "note"));
});

test("the mode is offline from a pass's start to its end or the run's, and live otherwise", () => {
  assert.equal(fluxNodeMode([]), "live");
  assert.equal(fluxNodeMode([started]), "offline");
  assert.equal(fluxNodeMode([started, ended]), "live");
  assert.equal(fluxNodeMode([started, event.ended(3)]), "live");
});

test("the follower reports the mode while offline work runs", async () => {
  const port = fakePort();
  const follower = createFluxNodeFollower({ port, where: () => ({}), onChange: () => undefined, retryMs: 0 });
  follower.follow({ runId: "run-1" });
  assert.equal(follower.mode(), "live");
  port.push("run-1", started);
  await settle();
  assert.equal(follower.mode(), "offline");
  port.push("run-1", ended);
  await settle();
  assert.equal(follower.mode(), "live");
  follower.dispose();
});

test("the answer says what the offline engine found, or why it did not run", () => {
  const line = (offline: NonNullable<ReturnType<typeof fluxNodeOutcome>["offline"]>) => answerModel(fluxNodeOutcome({ ...RESULT, offline }), { reportsSpend: true, canAddBudget: true })?.offline;
  assert.equal(line({ ran: true, verdict: "Every recording passed", passed: 3, failed: 0, notCovered: 1 }), "Checked offline: Every recording passed (3 passed, 0 failed, 1 not covered).");
  assert.equal(line({ ran: false, passed: 0, failed: 0, notCovered: 0, note: "There was nothing to run it on." }), "The offline check did not run: There was nothing to run it on.");
  assert.equal(line({ ran: false, passed: 0, failed: 0, notCovered: 0 }), "The offline check did not run.");
  assert.equal(answerModel(fluxNodeOutcome(RESULT), { reportsSpend: true, canAddBudget: true })?.offline, undefined);
});
