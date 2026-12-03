// The chat as a wrapper over FluxNode runs, end to end under a fake DOM: a turn whose answer carries
// `run.runId` is followed through the client's FluxNode port, its steps are the chat's own step
// messages, a question it waits on is answered through the port, Stop goes through the port by the
// run's id, its ending is an answer turn whose Run again and Carry on start runs through the port,
// and a chat whose client has no FluxNode port works as it always has.

import assert from "node:assert/strict";
import { test } from "vitest";
import { createChatWidget, type ChatWidget } from "../../chat-widget.ts";
import { fake, withFakeDocument, type FakeElement } from "../../../testing/index.ts";
import { targetCore, type TargetCore } from "../../conversation/tests/target-core.ts";
import { event, fakePort, RESULT, settle, type FakePort } from "./fake-port.ts";
import type { ChatOpenControlFactory, ChatResult, ChatTransport } from "../../ports/index.ts";
import { hostStatus } from "../../tests/host-status.ts";
import { messageTransport, TEST_MESSAGES, type TestMessage } from "../../tests/message-transport.ts";

const opener: ChatOpenControlFactory = () => ({ element: document.createElement("a"), observe: () => undefined });
const HANDLE = "h".repeat(24);

type Mounted = { chat: ChatWidget; root: FakeElement; core: TargetCore; port: FakePort; own: string[] };

/** The chat on a Core whose first reply starts run `run-1`, over `port`; `withPort` false leaves the client with no FluxNode port. */
async function mounted(check: (mounted: Mounted) => Promise<void>, withPort = true): Promise<void> {
  await withFakeDocument(async () => {
    const core = targetCore([{ conversationId: "conv-1", subjectKind: "project", subjectId: "project-1", turns: [] }]);
    const port = fakePort();
    const own: string[] = [];
    const request = async <T>(message: TestMessage): Promise<ChatResult<T>> => core.request<T>(message);
    const base = messageTransport(request);
    const transport: ChatTransport = {
      ...base,
      conversation: {
        ...base.conversation,
        send: async (message) => {
          const sent = await base.conversation.send(message);
          return sent.ok ? { ok: true, value: { ...sent.value, run: { runId: "run-1", name: "chat.abc" } } } : sent;
        }
      },
      runs: {
        ...base.runs,
        stop: async (target) => (own.push(`stop:${target.runId ?? target.flowId}`), { ok: true, value: {} })
      },
      ...(withPort ? { fluxNodes: port } : {})
    };
    const chat = createChatWidget(transport, { openControl: opener });
    chat.render(hostStatus({ connected: true, projectId: "project-1" }));
    chat.setActive(true);
    await settle();
    try {
      await check({ chat, root: fake(chat.element), core, port, own });
    } finally {
      chat.setActive(false);
    }
  });
}

function say(root: FakeElement, text: string): void {
  const box = root.descendants().find((element) => element.id === "conversationInput")!;
  box.value = text;
  box.dispatch("input");
  box.dispatch("keydown", { key: "Enter", shiftKey: false, isComposing: false, keyCode: 13, preventDefault: () => undefined });
}

const press = (root: FakeElement, action: string): FakeElement => {
  const button = root.descendants().find((element) => element.getAttribute("data-action") === action);
  assert.ok(button, `a button for ${action}`);
  return button!;
};
const buttons = (root: FakeElement): string[] => root.descendants().map((element) => element.getAttribute("data-action")).filter((action): action is string => action !== null && action !== undefined);
const stepTitles = (root: FakeElement): string[] => root.byClass("chat-step-title").map((title) => title.textContent);

test("a turn whose answer carries a run is followed through the port, and its steps are the chat's step messages", async () => {
  await mounted(async ({ root, port }) => {
    say(root, "Find cheap lamps");
    await settle();
    assert.deepEqual(port.calls.filter(([name]) => name === "events"), [["events", "run-1", undefined]]);
    port.push("run-1", event.step(1, "started"));
    await settle();
    assert.ok(stepTitles(root).some((title) => title.includes("Open the shop")), `a step message in ${JSON.stringify(stepTitles(root))}`);
    const stop = root.byClass("chat-stop")[0]!;
    assert.equal(stop.parentNode?.hidden, false, "Stop is offered while the run works");
  });
});

test("Stop goes through the FluxNode port by the run's id, not the client's own runs port", async () => {
  await mounted(async ({ root, port, own }) => {
    say(root, "Find cheap lamps");
    await settle();
    port.push("run-1", event.step(1, "started"));
    await settle();
    root.byClass("chat-stop")[0]!.dispatch("click");
    await settle();
    assert.deepEqual(port.calls.filter(([name]) => name === "stop"), [["stop", "run-1"]]);
    assert.deepEqual(own, []);
  });
});

test("a question the run waits on shows in the dock and is answered through the port", async () => {
  await mounted(async ({ root, port }) => {
    say(root, "Find cheap lamps");
    await settle();
    const card = root.byClass("chat-run-ask")[0]!;
    assert.equal(card.hidden, true, "nothing is asked yet");
    port.push("run-1", { runId: "run-1", seq: 1, at: 2_000, type: "person_needed", eventId: "ev-1", need: "sign_in", reason: "Sign in to the shop, then press Continue." });
    await settle();
    assert.equal(card.hidden, false);
    assert.ok(card.textContent.includes("Sign in to the shop"));
    press(root, "run-ask-done").dispatch("click");
    await settle();
    assert.deepEqual(port.calls.find(([name]) => name === "answer"), ["answer", "run-1", "ev-1", "done", undefined]);
    assert.equal(card.hidden, true, "answered, it goes");
  });
});

test("Take over goes through the port as control, and the run's ending is an answer turn", async () => {
  await mounted(async ({ root, port }) => {
    say(root, "Find cheap lamps");
    await settle();
    port.push("run-1", event.step(1, "started"));
    await settle();
    const take = root.byClass("chat-hold")[0]!;
    take.dispatch("click");
    await settle();
    assert.deepEqual(port.calls.find(([name]) => name === "control"), ["control", "run-1", "take_over"]);
    port.push("run-1", event.ended(2));
    await settle();
    await settle();
    assert.ok(buttons(root).includes("run-again"), `an answer turn in ${JSON.stringify(buttons(root))}`);
  });
});

test("Run again starts the FluxNode by name and follows the new run", async () => {
  await mounted(async ({ root, port }) => {
    say(root, "Find cheap lamps");
    await settle();
    port.push("run-1", event.ended(1));
    await settle();
    await settle();
    press(root, "run-again").dispatch("click");
    await settle();
    assert.deepEqual(port.calls.find(([name]) => name === "start"), ["start", { name: "chat.abc" }]);
    assert.deepEqual(port.calls.filter(([name]) => name === "events").map((call) => call[1]), ["run-1", "run-2"]);
  });
});

test("Carry on on a run that ran out of budget starts from its resume handle with the budget added", async () => {
  await mounted(async ({ root, port }) => {
    say(root, "Find cheap lamps");
    await settle();
    port.push("run-1", event.ended(1, { ...RESULT, status: "budget_out", resumeHandle: HANDLE, cost: { calls: 9, tokens: 100, usd: 0.25 } }));
    await settle();
    await settle();
    press(root, "add-budget").dispatch("click");
    await settle();
    assert.deepEqual(port.calls.find(([name]) => name === "start"), ["start", { resumeHandle: HANDLE, addBudgetUsd: 0.25 }]);
  });
});

test("a client with no FluxNode port keeps the old paths: the send's run is not followed and Stop is the client's", async () => {
  await mounted(async ({ root, port, core }) => {
    say(root, "Find cheap lamps");
    await settle();
    assert.equal(core.sent.filter((message) => message.type === TEST_MESSAGES.panelConversationSend).length, 1);
    assert.deepEqual(port.calls, []);
    assert.equal(root.byClass("chat-run-ask")[0]!.hidden, true);
  }, false);
});

test("a run read back after a restart asks for its secret inputs in the chat, carries on with them, and the chat that leaves the screen forgets what was typed", async () => {
  const secret = "hunter22-secret";
  await mounted(async ({ chat, root, port }) => {
    say(root, "Find cheap lamps");
    await settle();
    port.push("run-1", event.ended(1, { ...RESULT, status: "waiting_for_person", waitingFor: "Core restarted. Give them again.", waitingReason: "person", resumeHandle: HANDLE, secretInputsNeeded: [{ name: "code", takes: "text" }] }));
    await settle();
    await settle();
    const field = root.byClass("secret-input")[0]!;
    assert.equal(field.getAttribute("type"), "password");
    assert.ok(!buttons(root).some((action) => action === "carry-on" || action === "keep-going"));
    field.value = secret;
    chat.setActive(false);
    assert.equal(field.value, "");
    chat.setActive(true);
    await settle();
    root.byClass("secret-input")[0]!.value = secret;
    press(root, "give-secret-inputs").dispatch("click");
    await settle();
    await settle();
    assert.deepEqual(port.calls.filter(([name]) => name === "start"), [["start", { resumeHandle: HANDLE, secretInputs: { code: secret } }]]);
    assert.ok(port.calls.some(([name, runId]) => name === "events" && runId === "run-2"), "the run that carries it on is followed");
    const held = JSON.stringify(root.descendants().map((element) => [element.value, [...element.attributes], element.textContent]));
    assert.ok(!held.includes(secret));
    assert.equal(root.byClass("secret-input").length, 0, "it is asked for once");
  });
});
