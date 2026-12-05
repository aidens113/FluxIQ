import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { EnvironmentNode } from "../../node/index.ts";
import { checkEnvironmentView, defineEnvironment, environmentNodeId } from "../index.ts";

const environment = defineEnvironment({
  id: "kitchen",
  title: "Kitchen panel",
  runtime: "kitchen",
  attributes: { label: { weight: 1, showToModel: true }, pin: { showToModel: false } },
  identity: { idFrom: ["label"] },
  actions: { start: { description: "Start a timer.", params: z.object({ timer: environmentNodeId() }) } },
  guidance: { instructions: "Use the timers." }
});

describe("checkEnvironmentView", () => {
  it("accepts a clean view, where a secret attribute is named and its value left out", () => {
    const view = { settled: true, nodes: [{ ref: "a", attributes: { label: "Oven" }, actions: ["start"], children: [{ ref: "b", attributes: { label: "Lock" }, secret: ["pin"] }] }] };
    expect(checkEnvironmentView(environment, view)).toEqual({ ok: true });
  });

  it("checks every node of a view nested however deep", () => {
    let node: EnvironmentNode = { ref: "deepest", attributes: { label: "Fan" }, actions: ["fly"] };
    for (let level = 1; level < 10_000; level += 1) node = { ref: `n${level}`, attributes: {}, children: [node] };
    const result = checkEnvironmentView(environment, { settled: true, nodes: [node] });
    expect(result).toMatchObject({ ok: false, issues: [{ code: "environment.undeclared_node_action" }] });
    expect(result.ok ? [] : result.issues[0]!.path.split(".")).toHaveLength(10_001);
  });

  it("refuses an undeclared action, a secret that carries its value and a repeated ref", () => {
    const view = {
      settled: true,
      nodes: [
        { ref: "a", attributes: { label: "Oven" }, actions: ["start", "fly"] },
        { ref: "b", attributes: { label: "Fan", pin: "1234" }, secret: ["pin"], children: [{ ref: "a", attributes: {} }] }
      ]
    };
    const result = checkEnvironmentView(environment, view);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => [issue.path, issue.code])).toEqual([
      ["nodes[0].actions", "environment.undeclared_node_action"],
      ["nodes[1].secret", "environment.secret_value_sent"],
      ["nodes[1].children[0]", "environment.duplicate_ref"]
    ]);
    expect(JSON.stringify(result.issues)).not.toContain("1234");
  });

  it("refuses a secret that is not a list", () => {
    for (const secret of ["pin", 4, null, { pin: true }]) {
      const view = { settled: true, nodes: [{ ref: "a", attributes: { label: "Lock", pin: "5566" }, secret }] } as unknown as Parameters<typeof checkEnvironmentView>[1];
      const result = checkEnvironmentView(environment, view);
      expect(result.ok, JSON.stringify(secret)).toBe(false);
      if (result.ok) continue;
      expect(result.issues.map((issue) => [issue.path, issue.code])).toEqual([["nodes[0].secret", "environment.secret_not_a_list"]]);
      expect(JSON.stringify(result.issues)).not.toContain("5566");
    }
  });

  it("names a node by its place in the tree, never by its ref", () => {
    const view = { settled: true, nodes: [{ ref: "client-pointer-7", attributes: { label: "One" } }, { ref: "client-pointer-7", attributes: { label: "Two" } }] };
    const result = checkEnvironmentView(environment, view);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]!.message).toContain("nodes[0]");
    expect(JSON.stringify(result.issues)).not.toContain("client-pointer-7");
  });
});
