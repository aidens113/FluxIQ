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
    const entries = buildEnvironmentViewEntries(nodes, TEST_ATTRIBUTES, () => undefined);
    expect(entries.map((e) => e.node.ref)).toEqual(["b", "c", "d"]);
  });

  it("gives siblings of the same kind and actions the same shape, whatever their words and the parts beneath them", () => {
    const row = (ref: string, actions: string[] = []): EnvironmentNode => ({ ref, attributes: { kind: "row", ...(ref === "b" ? { label: "B" } : {}) }, actions, children: [{ ref: `${ref}x`, attributes: { label: ref } }] });
    const [a, b, c, d, e] = buildEnvironmentViewEntries([row("a"), row("b"), { ref: "c", attributes: { kind: "row" } }, row("d", ["open"]), { ref: "e", attributes: { kind: "field" } }], TEST_ATTRIBUTES, () => undefined);
    expect(b!.shape).toBe(a!.shape);
    expect(c!.shape).toBe(a!.shape);
    expect(d!.shape).not.toBe(a!.shape);
    expect(e!.shape).not.toBe(a!.shape);
    expect([...a!.parts]).toEqual([...b!.parts]);
    expect([...c!.parts]).toEqual([]);
  });

  it("tells siblings that show no kind by the attributes they show, secret ones apart", () => {
    const [a, b, c, d] = buildEnvironmentViewEntries([
      { ref: "a", attributes: { label: "A" } },
      { ref: "b", attributes: { label: "B", key: "never shown" } },
      { ref: "c", attributes: { label: "C", value: "1" } },
      { ref: "d", attributes: { label: "D", value: "1" }, secret: ["value"] }
    ], TEST_ATTRIBUTES, () => undefined);
    expect(b!.shape).toBe(a!.shape);
    expect(c!.shape).not.toBe(a!.shape);
    expect(d!.shape).toBe(a!.shape);
  });
});
