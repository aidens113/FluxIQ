import { describe, expect, it } from "vitest";
import { automationStudioGraphLoops } from "../graph-loops.ts";

const node = (id: string, definitionId = "builtin.policy.action") => ({ id, definitionId });
const edge = (sourceNodeId: string, sourcePortId: string, targetNodeId: string) => ({ id: `${sourceNodeId}.${sourcePortId}.${targetNodeId}`, sourceNodeId, sourcePortId, targetNodeId, targetPortId: "in" });
const HEADS = new Set(["head"]);
const members = (nodes: ReturnType<typeof node>[], edges: ReturnType<typeof edge>[]) => Object.fromEntries(automationStudioGraphLoops({ nodes, edges }, HEADS).map((loop) => [loop.headId, [...loop.members].sort()]));

describe("a graph's loops", () => {
  it("hold what a pass can run, and not the step after the loop", () => {
    expect(members([node("start"), node("again", "head"), node("read"), node("next"), node("end")], [edge("start", "success", "again"), edge("again", "body", "read"), edge("read", "success", "next"), edge("next", "success", "again"), edge("next", "ended", "end")]))
      .toEqual({ again: ["next", "read"] });
  });

  it("inside one another keep each its own steps", () => {
    const nodes = [node("start"), node("outer", "head"), node("open"), node("inner", "head"), node("read"), node("close"), node("end")];
    const edges = [edge("start", "success", "outer"), edge("outer", "body", "open"), edge("open", "success", "inner"), edge("inner", "body", "read"), edge("read", "success", "inner"), edge("read", "ended", "close"), edge("close", "success", "outer"), edge("outer", "done", "end")];
    expect(members(nodes, edges)).toEqual({ outer: ["close", "inner", "open", "read"], inner: ["read"] });
  });

  it("one after the other keep each its own steps", () => {
    const nodes = [node("start"), node("a", "head"), node("x"), node("b", "head"), node("y"), node("end")];
    const edges = [edge("start", "success", "a"), edge("a", "body", "x"), edge("x", "success", "a"), edge("a", "done", "b"), edge("b", "body", "y"), edge("y", "success", "b"), edge("b", "done", "end")];
    expect(members(nodes, edges)).toEqual({ a: ["x"], b: ["y"] });
  });
});
