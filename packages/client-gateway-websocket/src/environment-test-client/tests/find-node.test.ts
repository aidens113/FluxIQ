// A view is searched for a control by its ref however deep it nests.
import { describe, expect, it } from "vitest";
import type { EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import { findViewNode } from "../find-node.ts";

describe("a control of a view", () => {
  it.each([2, 1_000, 10_000])("is found by its ref at the innermost of %i levels, and one that is not there is not", (levels) => {
    const inner: EnvironmentNode = { ref: "r-inner", attributes: { role: "button", text: "Take" }, actions: ["tap"] };
    let node = inner;
    for (let level = levels - 2; level >= 0; level -= 1) node = { ref: `r-${level}`, attributes: { role: "row" }, children: [node] };
    const view = { settled: true, nodes: [{ ref: "r-first", attributes: {} }, node] };
    expect(findViewNode(view, "r-inner")?.node).toBe(inner);
    expect(findViewNode(view, "r-none")).toBeUndefined();
  });
});
