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

  it("continues detecting mutable row changes inside a shallow frozen list", () => {
    const row = { value: 1 };
    const items = [row];
    Object.freeze(items);
    const state = automationStudioRunState();
    state.loops.set(node.id, { items, index: 1 });
    const first = automationStudioRuntimeRepeatCheckpoint(flow, [node], { items }, {}, state);
    row.value = 2;
    const second = automationStudioRuntimeRepeatCheckpoint(flow, [node], { items }, {}, state);
    expect(first.kind).toBe("known");
    expect(second.kind).toBe("known");
    expect(second).not.toEqual(first);
  });
});
