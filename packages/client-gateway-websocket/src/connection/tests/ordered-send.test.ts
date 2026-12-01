// The ordered send (`sendAfterQueued`): a message whose meaning depends on what
// was sent before it always goes through the outbox, so it reaches the socket
// after every message queued before it, even while a flush is under way.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clientGatewayMemoryOutboxStore, type ClientGatewayOutboxStore } from "../../outbox/index.ts";
import { FakeSocket } from "./fake-socket.ts";
import { connectReady, harness, SYNTHETIC_TOKEN } from "./harness.ts";

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

/** A memory store whose reads can be held, so a flush can be caught while it is under way. */
function holdableStore() {
  const inner = clientGatewayMemoryOutboxStore();
  let held: Promise<void> | undefined;
  let release: () => void = () => undefined;
  const store: ClientGatewayOutboxStore = {
    read: async () => {
      if (held) await held;
      return await inner.read();
    },
    write: async (state) => await inner.write(state)
  };
  return {
    store,
    hold(): void {
      held = new Promise((resolve) => {
        release = () => {
          held = undefined;
          resolve();
        };
      });
    },
    release: () => release()
  };
}

const ack = { declarationSessionId: "wire.1", reporting: [] };

describe("FluxIQClientGatewayConnection ordered send", () => {
  it("reaches the socket after a queued result, even while a flush of it is under way", async () => {
    const holdable = holdableStore();
    const h = harness({ token: SYNTHETIC_TOKEN, store: holdable.store, onSessionReady: (connection) => connection.markSessionReady() });
    await h.outbox.setLineage("lineage.stored");
    await h.connection.send("client.action_result", { commandId: "cmd-1", status: "succeeded" });
    const socket = await connectReady(h);

    holdable.hold();
    const flushing = h.connection.flushQueue();
    const ordered = h.connection.sendAfterQueued("client.commands_forgotten", ack);
    await h.settle();
    expect(socket.sentTypes(), "nothing overtakes the flush that is held").toEqual(["client.hello"]);

    holdable.release();
    await flushing;
    await ordered;
    expect(socket.sentTypes()).toEqual(["client.hello", "client.action_result", "client.commands_forgotten"]);
    expect(await h.outbox.size()).toBe(0);
    expect(h.connection.statusFields().queueSize).toBe(0);
  });

  it("is only queued while no session is ready, and goes out after what was queued before it once one is", async () => {
    const h = harness({ token: SYNTHETIC_TOKEN });
    await h.outbox.setLineage("lineage.stored");
    await h.connection.send("client.action_result", { commandId: "cmd-1", status: "succeeded" });
    await h.connection.sendAfterQueued("client.commands_forgotten", ack);
    expect(await h.outbox.size()).toBe(2);
    const socket = await connectReady(h);
    expect(socket.sentTypes()).toEqual(["client.hello", "client.action_result", "client.commands_forgotten"]);
  });

  it("rejects when its flush fails, and stays queued behind what it follows", async () => {
    const h = harness({ token: SYNTHETIC_TOKEN, onSessionReady: (connection) => connection.markSessionReady() });
    await h.outbox.setLineage("lineage.stored");
    await h.connection.send("client.action_result", { commandId: "cmd-1", status: "succeeded" });
    const socket = await connectReady(h);
    socket.refusedTypes.add("client.action_result");
    await expect(h.connection.sendAfterQueued("client.commands_forgotten", ack)).rejects.toThrow("The fake socket refused the send.");
    expect(socket.sentTypes()).toEqual(["client.hello"]);
    expect((await h.store.read()).entries.map((entry) => entry.message.type)).toEqual(["client.action_result", "client.commands_forgotten"]);

    socket.refusedTypes.clear();
    await h.connection.flushQueue();
    expect(socket.sentTypes()).toEqual(["client.hello", "client.action_result", "client.commands_forgotten"]);
  });

  it("runs one flush at a time: one asked for during another waits for it, then delivers what was queued since", async () => {
    const holdable = holdableStore();
    const h = harness({ token: SYNTHETIC_TOKEN, store: holdable.store, onSessionReady: (connection) => connection.markSessionReady() });
    await h.outbox.setLineage("lineage.stored");
    await h.connection.send("client.action_result", { commandId: "cmd-1", status: "succeeded" });
    const socket = await connectReady(h);

    holdable.hold();
    const first = h.connection.flushQueue();
    const second = h.connection.flushQueue();
    await h.settle();
    expect(socket.sentTypes()).toEqual(["client.hello"]);
    holdable.release();
    await Promise.all([first, second]);
    expect(socket.sentTypes()).toEqual(["client.hello", "client.action_result"]);
    expect(await h.outbox.size()).toBe(0);
  });
});
