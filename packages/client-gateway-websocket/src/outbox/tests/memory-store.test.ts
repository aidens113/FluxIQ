import { describe, expect, it } from "vitest";
import { clientGatewayMemoryOutboxStore } from "../index.ts";
import { binding, entry, stateUpdate } from "./messages.ts";

describe("clientGatewayMemoryOutboxStore", () => {
  it("starts with an empty head and no entries", async () => {
    const store = clientGatewayMemoryOutboxStore();
    expect(await store.head()).toEqual({});
    expect(await store.entries()).toEqual([]);
    expect(await store.entry(0)).toBeUndefined();
  });

  it("keeps the head it was given, copied so later changes to it do not reach the store", async () => {
    const store = clientGatewayMemoryOutboxStore();
    const head = { lineage: "lineage.1", held: { first: 0, next: 1, count: 1, bytes: 10 }, lost: { count: 1, byReason: { byte_budget: 1 } } };
    await store.write(head, { sequence: 0, entry: entry(stateUpdate(), binding("lineage.1", null)) });
    head.lineage = "lineage.changed";
    head.held.count = 9;
    head.lost.byReason.byte_budget = 9;
    expect(await store.head()).toEqual({ lineage: "lineage.1", held: { first: 0, next: 1, count: 1, bytes: 10 }, lost: { count: 1, byReason: { byte_budget: 1 } } });
  });

  it("hands out copies of the head, so a reader cannot change what is stored", async () => {
    const store = clientGatewayMemoryOutboxStore();
    await store.write({ held: { first: 0, next: 0, count: 0, bytes: 0 } });
    (await store.head()).held!.count = 5;
    expect((await store.head()).held!.count).toBe(0);
  });

  it("stores one entry with a write, reads it by its number, and lists entries in queue order", async () => {
    const store = clientGatewayMemoryOutboxStore();
    const first = entry(stateUpdate(), binding("lineage.1", null));
    const second = entry(stateUpdate(), binding("lineage.1", null));
    await store.write({}, { sequence: 7, entry: second });
    await store.write({}, { sequence: 3, entry: first });
    expect(await store.entry(3)).toBe(first);
    expect(await store.entry(4)).toBeUndefined();
    expect((await store.entries()).map(({ sequence }) => sequence)).toEqual([3, 7]);
  });

  it("removes the entries under the numbers given and ignores a number that holds nothing", async () => {
    const store = clientGatewayMemoryOutboxStore();
    for (let sequence = 0; sequence < 4; sequence += 1) await store.write({}, { sequence, entry: entry(stateUpdate(), binding("lineage.1", null)) });
    await store.remove([1, 2, 9]);
    expect((await store.entries()).map(({ sequence }) => sequence)).toEqual([0, 3]);
  });
});
