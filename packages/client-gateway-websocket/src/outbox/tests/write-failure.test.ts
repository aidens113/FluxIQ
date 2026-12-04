import { describe, expect, it } from "vitest";
import { ClientGatewayOutbox, clientGatewayMemoryOutboxStore, type ClientGatewayOutboxStore } from "../index.ts";
import { binding, stateUpdate } from "./messages.ts";
import { stored } from "./stored.ts";

const own = binding("lineage.1", "project.1");

// A store over memory whose writes throw while `refuse` says so, the way a
// storage area over its quota refuses a write. `holding` is how many entries
// the store would hold after the write, and `adding` whether the write brings
// one: a full area still takes a head that replaces the head it has.
function refusingStore(refuse: (holding: number, adding: boolean) => boolean) {
  const inner = clientGatewayMemoryOutboxStore();
  let attempts = 0;
  const store: ClientGatewayOutboxStore & { attempts(): number } = {
    ...inner,
    async write(head, added) {
      attempts += 1;
      if (refuse((await inner.entries()).length + (added ? 1 : 0), added !== undefined)) throw new Error("The storage area is full.");
      await inner.write(head, added);
    },
    attempts: () => attempts
  };
  return { store, inner };
}

describe("ClientGatewayOutbox when the store refuses a write", () => {
  it("never throws: lets the oldest half go until the entry fits, keeps the order, and counts write_failed", async () => {
    let quota = Number.POSITIVE_INFINITY;
    const { store, inner } = refusingStore((holding, adding) => adding && holding > quota);
    const outbox = new ClientGatewayOutbox(store);
    const messages = Array.from({ length: 8 }, () => stateUpdate());
    for (const message of messages.slice(0, 7)) await outbox.enqueue(message, own);
    quota = 3;
    // The eighth is refused with 7 held: 4 go, it is refused with 3 held, 2 go, and it fits beside the last one.
    expect(await outbox.enqueue(messages[7]!, own)).toBe(2);
    const state = await stored(inner);
    expect(state.entries.map((queued) => queued.message.id)).toEqual(messages.slice(6).map((message) => message.id));
    expect(state.lost).toEqual({ count: 6, byReason: { write_failed: 6 } });
    expect((await inner.entries()).length).toBe(2);
    expect(await outbox.size()).toBe(2);
  });

  it("counts the new entry lost when the store refuses it with nothing else queued", async () => {
    const { store, inner } = refusingStore((_holding, adding) => adding);
    const outbox = new ClientGatewayOutbox(store);
    expect(await outbox.enqueue(stateUpdate(), own)).toBe(0);
    expect(await stored(inner)).toEqual({ entries: [], lost: { count: 1, byReason: { write_failed: 1 } } });
  });

  it("holds a loss it could not write, and writes it with the next write that succeeds", async () => {
    let broken = false;
    const { store, inner } = refusingStore(() => broken);
    const outbox = new ClientGatewayOutbox(store);
    const first = stateUpdate();
    await outbox.enqueue(first, own);
    broken = true;
    // Not even the head can be written: the store keeps what it had, and only the new entry is lost.
    expect(await outbox.enqueue(stateUpdate(), own)).toBe(1);
    expect((await stored(inner)).entries.map((queued) => queued.message.id)).toEqual([first.id]);
    expect((await stored(inner)).lost).toBeUndefined();
    expect(await outbox.lost()).toEqual({ count: 1, byReason: { write_failed: 1 } });
    broken = false;
    const next = stateUpdate();
    expect(await outbox.enqueue(next, own)).toBe(2);
    const state = await stored(inner);
    expect(state.entries.map((queued) => queued.message.id)).toEqual([first.id, next.id]);
    expect(state.lost).toEqual({ count: 1, byReason: { write_failed: 1 } });
  });

  it("merges a held loss into the next write of any kind", async () => {
    let broken = false;
    const { store, inner } = refusingStore(() => broken);
    const outbox = new ClientGatewayOutbox(store);
    broken = true;
    await outbox.enqueue(stateUpdate(), own);
    broken = false;
    await outbox.setLineage("lineage.1");
    expect((await stored(inner)).lost).toEqual({ count: 1, byReason: { write_failed: 1 } });
  });

  it("counts a held loss once when a later entry is over the byte budget", async () => {
    let broken = true;
    const { store, inner } = refusingStore(() => broken);
    const outbox = new ClientGatewayOutbox(store, { byteBudget: 10, measure: (entry) => entry.message.type === "client.state_update" ? 20 : 1 });
    await outbox.enqueue(stateUpdate(), own);
    expect(await outbox.lost()).toEqual({ count: 1, byReason: { byte_budget: 1 } });
    broken = false;
    await outbox.enqueue(stateUpdate(), own);
    expect((await stored(inner)).lost).toEqual({ count: 2, byReason: { byte_budget: 2 } });
    expect(await outbox.lost()).toEqual({ count: 2, byReason: { byte_budget: 2 } });
  });

  it("keeps working on later operations after a refused write", async () => {
    let broken = true;
    const { store } = refusingStore(() => broken);
    const outbox = new ClientGatewayOutbox(store);
    await outbox.enqueue(stateUpdate(), own);
    broken = false;
    expect(await outbox.enqueue(stateUpdate(), own)).toBe(1);
    expect(store.attempts()).toBeGreaterThan(1);
  });
});
