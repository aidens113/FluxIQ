// The widget handle's followRun(runId): a run a screen beside the chat started is followed like a turn's run.

import assert from "node:assert/strict";
import { test } from "vitest";
import { createChatWidget } from "../../chat-widget.ts";
import { fake, withFakeDocument } from "../../../testing/index.ts";
import { targetCore } from "../../conversation/tests/target-core.ts";
import type { ChatOpenControlFactory, ChatResult, ChatTransport } from "../../ports/index.ts";
import { hostStatus } from "../../tests/host-status.ts";
import { messageTransport, type TestMessage } from "../../tests/message-transport.ts";
import { event, fakePort, settle } from "./fake-port.ts";

const opener: ChatOpenControlFactory = () => ({ element: document.createElement("a"), observe: () => undefined });

async function mounted(withPort: boolean, check: (chat: ReturnType<typeof createChatWidget>, root: ReturnType<typeof fake>, port: ReturnType<typeof fakePort>) => Promise<void>): Promise<void> {
  await withFakeDocument(async () => {
    const core = targetCore([{ conversationId: "conv-1", subjectKind: "project", subjectId: "project-1", turns: [] }]);
    const port = fakePort();
    const request = async <T>(message: TestMessage): Promise<ChatResult<T>> => core.request<T>(message);
    const transport: ChatTransport = { ...messageTransport(request), ...(withPort ? { fluxNodes: port } : {}) };
    const chat = createChatWidget(transport, { openControl: opener });
    chat.render(hostStatus({ connected: true, projectId: "project-1" }));
    chat.setActive(true);
    await settle();
    try {
      await check(chat, fake(chat.element), port);
    } finally {
      chat.setActive(false);
    }
  });
}

test("a run a screen started is followed: its steps show, Stop goes through the port, and Run again uses its name", async () => {
  await mounted(true, async (chat, root, port) => {
    chat.followRun("run-1", { name: "tasks.prices" });
    await settle();
    assert.deepEqual(port.calls.filter(([name]) => name === "events"), [["events", "run-1", undefined]]);
    port.push("run-1", event.step(1, "started"));
    await settle();
    assert.ok(root.byClass("chat-step-title").some((title) => title.textContent.includes("Open the shop")));
    root.byClass("chat-stop")[0]!.dispatch("click");
    await settle();
    assert.deepEqual(port.calls.filter(([name]) => name === "stop"), [["stop", "run-1"]]);
    port.push("run-1", event.ended(2, { ...(await import("./fake-port.ts")).RESULT, name: "tasks.prices" }));
    await settle();
    await settle();
    const again = root.descendants().find((element) => element.getAttribute("data-action") === "run-again");
    assert.ok(again, "its answer turn offers Run again");
    again!.dispatch("click");
    await settle();
    assert.deepEqual(port.calls.find(([name]) => name === "start"), ["start", { name: "tasks.prices" }]);
  });
});

test("following the same run twice follows it once, and a client with no port ignores the call", async () => {
  await mounted(true, async (chat, _root, port) => {
    chat.followRun("run-1");
    chat.followRun("run-1");
    await settle();
    assert.equal(port.calls.filter(([name]) => name === "events").length, 1);
  });
  await mounted(false, async (chat, _root, port) => {
    chat.followRun("run-1");
    await settle();
    assert.deepEqual(port.calls, []);
  });
});
