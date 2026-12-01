import { describe, expect, it } from "vitest";
import type { EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import { buildEnvironmentViewEntries } from "../build-entries.ts";
import { TEST_ATTRIBUTES } from "./support.ts";

describe("buildEnvironmentViewEntries", () => {
  it("drops nodes with nothing to show and keeps their children in place", () => {
    const nodes: EnvironmentNode[] = [
      { ref: "a", attributes: { key: "x" }, children: [{ ref: "b", attributes: { kind: "button" } }, { ref: "c", attributes: { label: "Hi" } }] },
      { ref: "d", attributes: {}, actions: ["open"] },
      { ref: "e", attributes: { value: "hidden" }, secret: ["value"] }
    ];
    const entries = buildEnvironmentViewEntries(nodes, TEST_ATTRIBUTES);
    expect(entries.map((e) => e.node.ref)).toEqual(["b", "c", "d"]);
  });

  it("gives siblings with the same shown attributes, actions and child shape the same shape", () => {
    const row = (ref: string, actions: string[] = []): EnvironmentNode => ({ ref, attributes: { kind: "row" }, actions, children: [{ ref: `${ref}x`, attributes: { label: ref } }] });
    const [a, b, c, d] = buildEnvironmentViewEntries([row("a"), row("b"), { ref: "c", attributes: { kind: "row" } }, row("d", ["open"])], TEST_ATTRIBUTES);
    expect(a!.shape).toBe(b!.shape);
    expect(a!.shape).not.toBe(c!.shape);
    expect(a!.shape).not.toBe(d!.shape);
  });
});
