// Regression tests for duplicate tool/step cards: when a single-action tool
// (such as `core.run_node`) emits an inner executor `step` announcement while
// open, it must never spawn a companion `step` card that auto-closes as green
// Done on the next event (especially when the tool fails or times out).
// Standalone playback steps and multi-step test runs keep their step cards.

import assert from "node:assert/strict";
import { test } from "vitest";
import type { ClientGatewayActivity } from "fluxiq/ui";
import { activityEvent } from "../../../tests/activity-fixture.ts";
import { cardWords } from "../card-words.ts";
import { stepMessages } from "../messages.ts";

type Detail = NonNullable<ClientGatewayActivity["detail"]>;

const thought = (sequence: number, title: string, text: string) =>
  activityEvent(sequence, { phase: "exploring", label: title, detail: { kind: "thought", title, text, status: "succeeded" } });

const tool = (sequence: number, title: string, status: Detail["status"], fields: Partial<Detail> = {}, phase: ClientGatewayActivity["phase"] = "exploring") =>
  activityEvent(sequence, { phase, detail: { kind: "tool", title, ref: "core.run_node", ...(status === undefined ? {} : { status }), ...fields } });

const innerStep = (sequence: number, title: string, nodeId = "n1.read", index = 1, count = 1, definition = "web.output.dom-extract_list") =>
  activityEvent(sequence, {
    phase: "running",
    label: `Running step ${index} of ${count}: ${title}`,
    step: { index, count, nodeId, label: title },
    detail: { kind: "step", title, status: "started", ref: nodeId, text: `Node: ${definition}` }
  });

test("a failed or timed-out core.run_node read never spawns a companion step card that auto-closes as Done", () => {
  const events = [
    thought(1, "Reading the list", "Read all rows from the directory."),
    tool(2, "Reading the list", "started", { text: "Node: web.output.dom-extract_list" }),
    innerStep(3, "Reading the list"),
    tool(4, "Reading the list", "failed", { text: "Result: client_gateway.answer_lost · Node: web.output.dom-extract_list" }),
    thought(5, "Looking over the whole page", "Check what is still visible after the timeout.")
  ];
  const messages = stepMessages(events, 100);
  const cards = messages.flatMap((message) => message.actions);
  assert.equal(cards.length, 1, "only the owning tool card is shown");
  assert.deepEqual([cards[0]!.kind, cards[0]!.outcome], ["read", "failed"]);
  assert.equal(messages.some((message) => message.kind === "step"), false, "no companion step message");
  assert.equal(cards.some((card) => card.outcome === "done"), false, "no false green Done card");
});

test("a succeeded core.run_node read with an inner step announcement stays one card under its decision", () => {
  const events = [
    thought(1, "Reading the list", "Read all rows from the directory."),
    tool(2, "Reading the list", "started", { text: "Node: web.output.dom-extract_list" }),
    innerStep(3, "Reading the list"),
    tool(4, "Reading the list", "succeeded", { text: "Result: web.read.succeeded · Rows: 40 · Node: web.output.dom-extract_list" }),
    tool(5, "Looking over the whole page", "succeeded", { ref: "web.inspect_current_page" })
  ];
  const messages = stepMessages(events, 100);
  assert.equal(messages.length, 1, "both tool cards stay under the same decision; inner step does not split it");
  assert.deepEqual(
    messages[0]!.actions.map((card) => [card.kind, card.outcome, cardWords(card, false).outcome]),
    [["read", "done", "Done: 40 rows"], ["look", "done", "Done"]]
  );
});

test("a failed direct explore/build tool with an inner step announcement leaves only the failed tool card", () => {
  const events = [
    thought(1, "Reading the list", "Extract rows directly."),
    tool(2, "Reading the list", "started", { ref: "custom.extract_list" }),
    innerStep(3, "Reading the list", "n1.extract", 1, 1, "custom.extract_list"),
    tool(4, "Reading the list", "succeeded", { ref: "custom.extract_list", text: "Result: custom.action.timeout" })
  ];
  const messages = stepMessages(events, 100);
  const cards = messages.flatMap((message) => message.actions);
  assert.equal(cards.length, 1);
  assert.deepEqual([cards[0]!.kind, cards[0]!.outcome], ["read", "failed"]);
});

test("a multi-step test tool keeps its inner step cards and marks an open step failed when the test tool fails", () => {
  const events = [
    tool(1, "Testing the Flow", "started", { ref: "core.test_candidate" }, "verifying"),
    innerStep(2, "Opening the page", "n1.open", 1, 2, "web.output.browser-navigate"),
    innerStep(3, "Reading the list", "n2.read", 2, 2, "web.output.dom-extract_list"),
    tool(4, "Testing the Flow", "failed", { ref: "core.test_candidate", text: "Result: web.action.timeout" }, "verifying")
  ];
  const messages = stepMessages(events, 100);
  const stepCards = messages.filter((message) => message.kind === "step").flatMap((message) => message.actions);
  assert.equal(stepCards.length, 2, "multi-step test keeps its distinct inner steps");
  assert.deepEqual(stepCards.map((card) => [card.kind, card.outcome]), [["navigate", "done"], ["read", "failed"]]);
});

test("standalone playback step cards without an owning tool card behave identically", () => {
  const playback = (sequence: number, fields: Partial<ClientGatewayActivity>) =>
    activityEvent(sequence, { activityId: "run:r1", subject: { kind: "run", id: "r1", projectId: "p" }, ...fields });
  const events = [
    playback(1, { phase: "running", step: { index: 1, count: 2, nodeId: "n1", label: "Open directory" }, detail: { kind: "step", title: "Open directory", status: "started", ref: "n1", text: "Node: web.output.browser-navigate" } }),
    playback(2, { phase: "running", step: { index: 2, count: 2, nodeId: "n2", label: "Reading the list" }, detail: { kind: "step", title: "Reading the list", status: "started", ref: "n2", text: "Node: web.output.dom-extract_list" } }),
    playback(3, { phase: "failed", final: true, detail: { kind: "step", title: "Run failed", status: "failed", text: "The read timed out." } })
  ];
  const messages = stepMessages(events, 100);
  const stepCards = messages.filter((message) => message.kind === "step").flatMap((message) => message.actions);
  assert.deepEqual(stepCards.map((card) => [card.kind, card.outcome]), [["navigate", "done"], ["read", "failed"]]);
});
