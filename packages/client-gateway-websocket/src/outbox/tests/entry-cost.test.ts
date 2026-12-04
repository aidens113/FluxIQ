// What queueing one message costs the store, and what the head stands for when a process stops between writing it and
// removing the entries it let go.

import { describe, expect, it } from "vitest";
import { ClientGatewayOutbox, clientGatewayMemoryOutboxStore, type ClientGatewayOutboxStore } from "../index.ts";
import { binding, recordingEvent, stateUpdate } from "./messages.ts";
import { seed, stored } from "./stored.ts";

const own = binding("lineage.1", "project.1");
const current = binding("lineage.1", "project.1", null);

// A store over memory that counts what each call moves, measured as JSON the way a storage area copies values.
function meteredStore() {
  const inner = clientGatewayMemoryOutboxStore();
  const calls = { head: 0, entry: 0, entries: 0, write: 0, remove: 0 };
  let bytes = 0;
  const weigh = (value: unknown): void => {
    bytes += JSON.stringify(value ?? null).length;
  };
  const store: ClientGatewayOutboxStore = {
    async head() {
      calls.head += 1;
      const head = await inner.head();
      weigh(head);
      return head;
    },
    async entry(sequence) {
      calls.entry += 1;
      const entry = await inner.entry(sequence);
      weigh(entry);
      return entry;
    },
    async entries() {
      calls.entries += 1;
      const entries = await inner.entries();
      weigh(entries);
      return entries;
    },
    async write(head, added) {
      calls.write += 1;
      weigh(head);
      weigh(added);
      await inner.write(head, added);
    },
    async remove(sequences) {
      calls.remove += 1;
      await inner.remove(sequences);
    }
  };
  return { store, inner, calls, moved: () => bytes };
}

describe("ClientGatewayOutbox cost of one message", () => {
  it("B-3: queueing reads the head and writes the head and that one entry, the 12,000th like the first", async () => {
    const { store, calls, moved } = meteredStore();
    const outbox = new ClientGatewayOutbox(store);
    // The first operation on a store with no head yet looks for entries once; the head it writes carries the count.
    await outbox.setLineage("lineage.1");
    const scans = calls.entries;
    const cost: number[] = [];
    for (let index = 0; index < 12_000; index += 1) {
      const before = moved();
      await outbox.enqueue(stateUpdate(), own);
      cost.push(moved() - before);
      // Said early too, so a queue that is read whole for each message fails here and not after twelve thousand reads of it.
      if (index === 9) expect(calls.entries).toBe(scans);
    }
    expect(await outbox.size()).toBe(12_000);
    // No operation read the whole queue, and none read another entry.
    expect(calls.entries).toBe(scans);
    expect(calls.entry).toBe(0);
    expect(calls.write).toBe(12_001);
    // The last message moves what the first moved, a few digits of its numbers aside.
    expect(cost.at(-1)!).toBeLessThan(cost[0]! + 64);
    expect(moved()).toBeLessThan(12_001 * (cost[0]! + 64));
  });

  it("B-3: at its byte budget each message lets the oldest go by reading that one entry", async () => {
    const { store, inner, calls } = meteredStore();
    const outbox = new ClientGatewayOutbox(store, { byteBudget: 1_000, measure: () => 1 });
    const messages = Array.from({ length: 12_000 }, () => stateUpdate());
    await outbox.enqueue(messages[0]!, own);
    const scans = calls.entries;
    for (const message of messages.slice(1)) await outbox.enqueue(message, own);
    expect(calls.entries).toBe(scans);
    expect(calls.entry).toBe(11_000);
    expect(calls.remove).toBe(11_000);
    const state = await stored(inner);
    expect(state.entries.map((queued) => queued.message.id)).toEqual(messages.slice(-1_000).map((message) => message.id));
    expect(state.lost).toEqual({ count: 11_000, byReason: { byte_budget: 11_000 } });
    expect((await inner.entries()).length).toBe(1_000);
  });

  it("delivers 12,000 queued messages in order with one read of the queue, and leaves nothing stored", async () => {
    const { store, inner, calls } = meteredStore();
    const outbox = new ClientGatewayOutbox(store);
    const messages = Array.from({ length: 12_000 }, () => stateUpdate());
    for (const message of messages) await outbox.enqueue(message, own);
    const scans = calls.entries;
    const sent: string[] = [];
    const outcome = await outbox.flush(current, async (message) => {
      sent.push(message.id);
    });
    expect(outcome).toEqual({ delivered: 12_000, dropped: 0, lost: undefined });
    expect(sent).toEqual(messages.map((message) => message.id));
    expect(calls.entries).toBe(scans + 1);
    expect(await inner.entries()).toEqual([]);
    expect(await outbox.size()).toBe(0);
  });
});

describe("ClientGatewayOutbox head and entries", () => {
  it("never gives a number twice: an entry queued after a flush is stored past every earlier one", async () => {
    const store = clientGatewayMemoryOutboxStore();
    const outbox = new ClientGatewayOutbox(store);
    await outbox.enqueue(stateUpdate(), own);
    await outbox.enqueue(stateUpdate(), own);
    await outbox.flush(current, async () => undefined);
    await outbox.enqueue(stateUpdate(), own);
    expect((await store.entries()).map(({ sequence }) => sequence)).toEqual([2]);
  });

  it("counts a stored queue whose head carries no count, measures what has no size, and stores the count", async () => {
    const { store, calls } = meteredStore();
    const messages = [stateUpdate(), stateUpdate(), stateUpdate()];
    await seed(store, { lineage: "lineage.1", entries: messages.map((message) => ({ binding: own, message })) });
    const outbox = new ClientGatewayOutbox(store, { measure: () => 7 });
    expect(await outbox.size()).toBe(3);
    expect(await store.head()).toEqual({ lineage: "lineage.1", held: { first: 0, next: 3, count: 3, bytes: 21 } });
    const scans = calls.entries;
    expect(await outbox.size()).toBe(3);
    expect(calls.entries).toBe(scans);
  });

  it("does not send again what the head let go when the removal after it never ran", async () => {
    const inner = clientGatewayMemoryOutboxStore();
    let stopped = false;
    // A process that stops after writing the head: its removal never reaches the store.
    const store: ClientGatewayOutboxStore = { ...inner, remove: async (sequences) => { if (!stopped) await inner.remove(sequences); } };
    const outbox = new ClientGatewayOutbox(store, { limit: 2 });
    const messages = [stateUpdate(), stateUpdate(), stateUpdate()];
    await outbox.enqueue(messages[0]!, own);
    await outbox.enqueue(messages[1]!, own);
    stopped = true;
    await outbox.enqueue(messages[2]!, own);
    stopped = false;
    expect((await inner.entries()).length).toBe(3);
    expect(await outbox.size()).toBe(2);
    const restarted = new ClientGatewayOutbox(inner, { limit: 2 });
    const sent: string[] = [];
    const outcome = await restarted.flush(current, async (message) => {
      sent.push(message.type === "client.error" ? "loss" : message.id);
    });
    expect(sent).toEqual(["loss", messages[1]!.id, messages[2]!.id]);
    expect(outcome.lost).toEqual({ count: 1, byReason: { count_limit: 1 } });
    expect(await inner.entries()).toEqual([]);
  });

  it("puts a head right at the next flush when it counts fewer entries than are stored", async () => {
    const store = clientGatewayMemoryOutboxStore();
    const outbox = new ClientGatewayOutbox(store, { measure: () => 5 });
    const messages = [stateUpdate(), stateUpdate(), stateUpdate()];
    for (const message of messages) await outbox.enqueue(message, own);
    await store.write({ held: { first: 0, next: 3, count: 1, bytes: 5 } });
    const failure = new Error("socket closed");
    await expect(outbox.flush(current, async (message) => {
      if (message.id === messages[1]!.id) throw failure;
    })).rejects.toBe(failure);
    expect(await store.head()).toEqual({ held: { first: 1, next: 3, count: 2, bytes: 10 } });
    expect((await store.entries()).map(({ sequence }) => sequence)).toEqual([1, 2]);
  });

  it("keeps the head's count true when queued recording events are removed from the middle", async () => {
    const store = clientGatewayMemoryOutboxStore();
    const outbox = new ClientGatewayOutbox(store, { byteBudget: 3, measure: () => 1 });
    const first = stateUpdate();
    const last = stateUpdate();
    await outbox.enqueue(first, own);
    await outbox.enqueue(recordingEvent("rec.1", "event.gone"), own);
    await outbox.enqueue(last, own);
    expect(await outbox.removeRecordingEvent("event.gone")).toBe(1);
    expect(await store.head()).toEqual({ held: { first: 0, next: 3, count: 2, bytes: 2 } });
    // Room for one more without a loss, and the oldest still goes first when the budget is passed.
    const more = [stateUpdate(), stateUpdate()];
    await outbox.enqueue(more[0]!, own);
    expect(await outbox.lost()).toBeUndefined();
    await outbox.enqueue(more[1]!, own);
    const state = await stored(store);
    expect(state.entries.map((queued) => queued.message.id)).toEqual([last.id, more[0]!.id, more[1]!.id]);
    expect(state.lost).toEqual({ count: 1, byReason: { byte_budget: 1 } });
  });
});
