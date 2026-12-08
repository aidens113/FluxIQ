import { describe, expect, it } from "vitest";
import { ComputePlacementQueue } from "../index.ts";

type Entry = { environmentId: string; workspaceId: string };

function served(queue: ComputePlacementQueue<Entry>, count: number): string[] {
  const order: string[] = [];
  for (let turn = 0; turn < count; turn += 1) {
    const head = queue.round()[0];
    if (head === undefined) break;
    queue.remove(head.environmentId);
    queue.served(head.workspaceId);
    order.push(head.environmentId);
  }
  return order;
}

describe("the queue of waiting starts", () => {
  it("is first in, first out within a workspace", () => {
    const queue = new ComputePlacementQueue<Entry>();
    for (const id of ["a1", "a2", "a3"]) queue.add({ environmentId: id, workspaceId: "ws-a" });
    expect(served(queue, 3)).toEqual(["a1", "a2", "a3"]);
  });

  it("takes turns across workspaces, so one workspace's burst never holds another's start behind all of it", () => {
    const queue = new ComputePlacementQueue<Entry>();
    for (let index = 1; index <= 5; index += 1) queue.add({ environmentId: `a${index}`, workspaceId: "ws-a" });
    queue.add({ environmentId: "b1", workspaceId: "ws-b" });
    queue.add({ environmentId: "c1", workspaceId: "ws-c" });
    queue.add({ environmentId: "b2", workspaceId: "ws-b" });
    expect(served(queue, 8)).toEqual(["a1", "b1", "c1", "a2", "b2", "a3", "a4", "a5"]);
  });

  it("offers the workspace served longest ago first, and refuses the same environment twice", () => {
    const queue = new ComputePlacementQueue<Entry>();
    queue.add({ environmentId: "a1", workspaceId: "ws-a" });
    queue.add({ environmentId: "b1", workspaceId: "ws-b" });
    queue.served("ws-b");
    queue.served("ws-a");
    expect(queue.round().map((entry) => entry.environmentId)).toEqual(["b1", "a1"]);
    expect(() => queue.add({ environmentId: "a1", workspaceId: "ws-a" })).toThrow(TypeError);
    expect(queue.remove("missing")).toBeUndefined();
    expect(queue.size).toBe(2);
  });
});
