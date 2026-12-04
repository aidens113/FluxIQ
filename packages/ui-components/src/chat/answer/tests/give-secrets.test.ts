// An answer that needs its run's secret inputs given again: masked fields in place of every other way to carry it on,
// sent once with Carry on, and nothing of what was typed in any later render, the state a redraw is told by included.

import assert from "node:assert/strict";
import { test } from "vitest";
import { createFakeChatResultsPort, fake, withFakeDocument, type FakeElement } from "../../../testing/index.ts";
import { fluxNodeOutcome } from "../../fluxnode/index.ts";
import { RESULT } from "../../fluxnode/tests/fake-port.ts";
import type { ChatAddBudgetQuery, ChatResult, ChatResultsPort, ChatTaskOutcome, FluxNodeRunResultView } from "../../ports/index.ts";
import { answerModel, createAnswerView } from "../index.ts";

const SECRET = "hunter22-secret";
const WORDS = "Core restarted, and it never keeps a run's secret inputs, such as passwords. Give them again to carry this run on from where it was.";
const NEEDS: FluxNodeRunResultView = { ...RESULT, status: "waiting_for_person", waitingFor: WORDS, waitingReason: "person", resumeHandle: "h".repeat(24), outputs: undefined, verdict: { label: "unverified" }, secretInputsNeeded: [{ name: "code", takes: "text" }, { name: "rows", takes: "json" }] };
/** The outcome of a run that needs its secrets, with `over` in place; a field given as undefined is left out. */
const outcome = (over: { [Field in keyof FluxNodeRunResultView]?: FluxNodeRunResultView[Field] | undefined } = {}): ChatTaskOutcome => fluxNodeOutcome(Object.fromEntries(Object.entries({ ...NEEDS, ...over }).filter(([, value]) => value !== undefined)) as FluxNodeRunResultView, { projectId: "project-1", budgetUsd: 0.25 });
const model = (given: ChatTaskOutcome, canAddBudget = true) => answerModel(given, { reportsSpend: true, canAddBudget })!;
const actions = (root: FakeElement): string[] => root.querySelectorAll("button").map((button) => button.getAttribute("data-action")).filter((action): action is string => action !== null);
const shown = (root: FakeElement): string => JSON.stringify([root, ...root.descendants()].map((element) => [element.id, element.className, element.value, [...element.attributes], element.textContent]));
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function port(answer: ChatResult<{ attemptId: string; budgetUsd: number }>): ChatResultsPort & { asked: ChatAddBudgetQuery[] } {
  const asked: ChatAddBudgetQuery[] = [];
  return { ...createFakeChatResultsPort(), asked, addBudgetAndCarryOn: async (query) => (asked.push(structuredClone(query)), answer) };
}

test("the wait is told in Core's words, and no way to carry it on without the secrets is offered", () => {
  const said = model(outcome());
  assert.equal(said.kind, "waiting");
  assert.equal(said.headline, "Waiting for you");
  assert.equal(said.lead, WORDS);
  assert.deepEqual(said.giveSecrets, { addUsd: 0, words: "Carry on", needed: NEEDS.secretInputsNeeded });
  assert.deepEqual([said.carryOn, said.addBudget, said.stuckActions, said.keepGoingCarriesOn], [undefined, undefined, false, false]);
  const cutOff = outcome();
  cutOff.attempt = { ...cutOff.attempt, status: "waiting_for_person", waitingFor: "interrupted" } as ChatTaskOutcome["attempt"];
  assert.deepEqual([model(cutOff).stuckActions, model(cutOff).keepGoingCarriesOn], [false, false]);
  // A spent budget asks for both at once; a person's stop asks before it goes on.
  const spent = model(outcome({ status: "budget_out", waitingFor: undefined, waitingReason: undefined, cost: { calls: 9, tokens: 5, usd: 0.25 } }));
  assert.deepEqual([spent.addBudget, spent.giveSecrets?.addUsd, spent.giveSecrets?.words], [undefined, 0.25, "Add $0.25 and carry on"]);
  const stopped = model(outcome({ status: "stopped", waitingFor: undefined, waitingReason: undefined }));
  assert.deepEqual([stopped.carryOn, stopped.giveSecrets?.words], [undefined, "Carry on"]);
  // A client that can carry nothing on still says why it waits, and asks for nothing it could not send.
  assert.deepEqual([model(outcome(), false).giveSecrets, model(outcome(), false).lead], [undefined, WORDS]);
});

test("the typed inputs go to the port once and to no later render", async () => {
  await withFakeDocument(async () => {
    const results = port({ ok: true, value: { attemptId: "run-2", budgetUsd: 0.25 } });
    let changed = 0;
    const view = createAnswerView({ results, onChanged: () => { changed += 1; } });
    view.update(outcome());
    const root = fake(view.element);
    assert.deepEqual(actions(root), ["give-secret-inputs"]);
    const [code, rows] = root.byClass("secret-input");
    code!.value = SECRET;
    rows!.value = `[{"password":"${SECRET}"}]`;
    // A read that changes the card while the person types keeps the fields and what is in them.
    view.update(outcome({ cost: { calls: 5, tokens: 1300, usd: 0.08 }, outputs: "So far: one page." }));
    assert.equal(root.byClass("secret-input")[0], code);
    assert.equal(code!.value, SECRET);
    root.byClass("secret-inputs-send")[0]!.dispatch("click");
    assert.ok(!shown(root).includes(SECRET), "empty while it is sent");
    await settle();
    assert.deepEqual(results.asked, [{ projectId: "project-1", attemptId: "run-1", addUsd: 0, secretInputs: { code: SECRET, rows: [{ password: SECRET }] } }]);
    assert.equal(changed, 1);
    assert.equal(root.byClass("answer-status")[0]!.textContent, "Carrying on.");
    const { secretInputsNeeded: _needed, resumeHandle: _handle, ...going } = outcome();
    view.update(going);
    assert.equal(root.byClass("secret-inputs").length, 0);
    assert.ok(!shown(root).includes(SECRET));
  });
});

test("the fields sit above the task's humanness, and a card that needs none has none", async () => {
  await withFakeDocument(async () => {
    const taskSettings = { read: async () => ({ ok: true as const, value: { starting: 40 } }), setHumanness: async () => ({ ok: true as const, value: {} }) };
    const view = createAnswerView({ results: createFakeChatResultsPort(), taskSettings });
    const { secretInputsNeeded: _needed, ...plain } = outcome();
    view.update(plain);
    const card = fake(view.element).byClass("answer-card")[0]!;
    assert.equal(card.byClass("secret-inputs").length, 0);
    view.update(outcome());
    assert.deepEqual(card.children.slice(-2).map((child) => child.className), ["secret-inputs", "answer-humanness"]);
    assert.equal(card.children[0]!.className, "answer-head");
    await settle();
  });
});

test("a refusal says what Core said, and a view that leaves the screen forgets what was typed", async () => {
  await withFakeDocument(async () => {
    const results = port({ ok: false, sentence: 'The secret inputs given do not fit this run. Give the input "rows" as it was when this run started.' });
    let changed = 0;
    const view = createAnswerView({ results, onChanged: () => { changed += 1; } });
    view.update(outcome());
    const root = fake(view.element);
    root.byClass("secret-input")[0]!.value = SECRET;
    root.byClass("secret-input")[1]!.value = "{}";
    root.byClass("secret-inputs-send")[0]!.dispatch("click");
    await settle();
    assert.equal(root.byClass("secret-inputs-said")[0]!.textContent, 'I could not carry it on. The secret inputs given do not fit this run. Give the input "rows" as it was when this run started.');
    assert.equal(root.byClass("secret-input").every((field) => field.value === ""), true);
    assert.equal(changed, 1, "it is read again: what it needs may have changed");
    root.byClass("secret-input")[0]!.value = SECRET;
    view.clear();
    assert.ok(!shown(root).includes(SECRET));
  });
});

test("a wait for a client is told as Core said it, and is carried on by its handle", async () => {
  await withFakeDocument(async () => {
    const waiting = outcome({ waitingReason: "client", waitingFor: "Connect a Kiosk client, then carry this on.", secretInputsNeeded: undefined });
    assert.equal(waiting.attempt.status === "waiting_for_person" && waiting.attempt.waitingFor, "client_not_connected");
    const said = model(waiting);
    assert.deepEqual([said.headline, said.lead, said.carryOn], ["Waiting for a client to connect", "Connect a Kiosk client, then carry this on.", { addUsd: 0, words: "Carry on" }]);
    const results = port({ ok: true, value: { attemptId: "run-2", budgetUsd: 0.25 } });
    const view = createAnswerView({ results });
    view.update(waiting);
    const root = fake(view.element);
    root.querySelectorAll("button").find((button) => button.getAttribute("data-action") === "carry-on")!.dispatch("click");
    await settle();
    assert.deepEqual(results.asked, [{ projectId: "project-1", attemptId: "run-1", addUsd: 0 }]);
  });
});
