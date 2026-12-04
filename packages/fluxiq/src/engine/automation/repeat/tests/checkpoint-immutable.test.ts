import { afterEach, describe, expect, it, vi } from "vitest";
import type { AutomationStudioFlowDocument } from "../../tests/fixture-contracts.ts";
import { automationStudioRunState } from "../../state/index.ts";
import { automationStudioRuntimeRepeatCheckpoint } from "../checkpoint.ts";

afterEach(() => vi.restoreAllMocks());
const node = { id: "each", definitionId: "builtin.control.for-each" };
const flow: AutomationStudioFlowDocument = { schemaVersion: "0.1", flowId: "immutable", ownerKind: "task", ownerId: "task", name: "Immutable dependencies", createdAt: 1, updatedAt: 1, nodes: [node], edges: [] };

describe("immutable repeat dependencies", () => {
  it("hashes a full immutable list once rather than walking it again each iteration", () => {
    const items = Array.from({ length: 10002 }, (_, value) => Object.freeze({ value }));
    Object.freeze(items);
    const state = automationStudioRunState();
    state.loops.set(node.id, { items, index: 1 });
    const descriptors = vi.spyOn(Object, "getOwnPropertyDescriptors");
    const first = automationStudioRuntimeRepeatCheckpoint(flow, [node], { items }, {}, state);
    const visits = () => descriptors.mock.calls.filter(args => args[0] === items).length;
    expect(first.kind).toBe("known");
    expect(visits()).toBe(1);
    state.loops.set(node.id, { items, index: 2 });
    const second = automationStudioRuntimeRepeatCheckpoint(flow, [node], { items }, {}, state);
    expect(second.kind).toBe("known");
    expect(second).not.toEqual(first);
    expect(visits()).toBe(1);
  });

  it("continues detecting mutable row changes inside a shallow frozen list wired into a node", () => {
    // No loop holds this list yet: it is what the node would be given, so it is read as it stands each time.
    const row = { value: 1 };
    const items = [row];
    Object.freeze(items);
    const state = automationStudioRunState();
    const first = automationStudioRuntimeRepeatCheckpoint(flow, [node], { items }, {}, state);
    row.value = 2;
    const second = automationStudioRuntimeRepeatCheckpoint(flow, [node], { items }, {}, state);
    expect(first.kind).toBe("known");
    expect(second.kind).toBe("known");
    expect(second).not.toEqual(first);
  });
});

describe("t1131 N4: the list a For Each holds is read once for the list the loop holds", () => {
  /** Rows that count every read of them, and are plain rows to anything reading. */
  function countedRows(length: number): { items: Array<{ value: number }>; reads: () => number } {
    let reads = 0;
    const counting: ProxyHandler<{ value: number }> = {
      ownKeys(target) {
        reads += 1;
        return Reflect.ownKeys(target);
      }
    };
    return { items: Array.from({ length }, (_, value) => new Proxy({ value }, counting)), reads: () => reads };
  }

  it.each([["frozen as a For Each leaves it", true], ["as a run that carried on restores it", false]])("reads rows that can still change once, and no pass after reads them again: the list %s", (_name, frozen) => {
    const { items, reads } = countedRows(500);
    if (frozen) Object.freeze(items);
    const state = automationStudioRunState();
    state.loops.set(node.id, { items, index: 1 });
    const first = automationStudioRuntimeRepeatCheckpoint(flow, [node], { items }, {}, state);
    expect(first.kind).toBe("known");
    const once = reads();
    expect(once).toBeGreaterThanOrEqual(items.length);
    const later = [2, 3, 4].map((index) => {
      state.loops.set(node.id, { items, index });
      return automationStudioRuntimeRepeatCheckpoint(flow, [node], { items }, {}, state);
    });
    expect(reads()).toBe(once);
    // The place the run kept is what tells one pass from the next.
    expect(new Set([first, ...later].map((checkpoint) => JSON.stringify(checkpoint))).size).toBe(4);
  });

  it("says the same for another list holding the same rows, and something else for other rows", () => {
    const at = (rows: Array<{ value: number }>) => {
      const state = automationStudioRunState();
      state.loops.set(node.id, { items: rows, index: 1 });
      return automationStudioRuntimeRepeatCheckpoint(flow, [node], {}, {}, state);
    };
    const first = at([{ value: 1 }, { value: 2 }]);
    expect(first.kind).toBe("known");
    expect(at([{ value: 1 }, { value: 2 }])).toEqual(first);
    expect(at([{ value: 1 }, { value: 3 }])).not.toEqual(first);
    expect(at(Object.freeze([Object.freeze({ value: 1 }), Object.freeze({ value: 2 })]) as Array<{ value: number }>).kind).toBe("known");
  });

  it("reads a held list of any length: 10,002 rows that are not frozen are known, not past what a digest reads", () => {
    const items = Array.from({ length: 10_002 }, (_, value) => ({ value }));
    const state = automationStudioRunState();
    state.loops.set(node.id, { items, index: 1 });
    expect(automationStudioRuntimeRepeatCheckpoint(flow, [node], { items }, {}, state).kind).toBe("known");
  });

  it("still reads a held list that is not plain JSON as it stands", () => {
    // A field with no value is nothing JSON holds, so this list is not read once and kept: each checkpoint reads it again.
    const items = [{ value: 1 }, { value: 2, gone: undefined }] as unknown as Array<{ value: number }>;
    const state = automationStudioRunState();
    state.loops.set(node.id, { items, index: 1 });
    const first = automationStudioRuntimeRepeatCheckpoint(flow, [node], { items }, {}, state);
    items[0]!.value = 3;
    const second = automationStudioRuntimeRepeatCheckpoint(flow, [node], { items }, {}, state);
    // Either the digest reads such a list, and then it sees the change, or it does not, and then it says so both times.
    if (first.kind === "known") expect(second).not.toEqual(first);
    else expect(second).toEqual(first);
  });
});
