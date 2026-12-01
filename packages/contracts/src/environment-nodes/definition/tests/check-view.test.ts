import { describe, expect, it } from "vitest";
import { z } from "zod";
import { checkEnvironmentView, defineEnvironment, environmentNodeId } from "../index.ts";

const environment = defineEnvironment({
  id: "kitchen",
  title: "Kitchen panel",
  runtime: "kitchen",
  attributes: { label: { weight: 1, showToModel: true }, pin: {} },
  identity: { idFrom: ["label"] },
  actions: { start: { description: "Start a timer.", params: z.object({ timer: environmentNodeId() }) } },
  guidance: { instructions: "Use the timers." }
});

describe("checkEnvironmentView", () => {
  it("accepts a clean view", () => {
    const view = { settled: true, nodes: [{ ref: "a", attributes: { label: "Oven" }, actions: ["start"], children: [{ ref: "b", attributes: { pin: "1" }, secret: ["pin"] }] }] };
    expect(checkEnvironmentView(environment, view)).toEqual({ ok: true });
  });

  it("refuses an undeclared action, a secret that is not on the node and a repeated ref", () => {
    const view = {
      settled: true,
      nodes: [
        { ref: "a", attributes: { label: "Oven" }, actions: ["start", "fly"] },
        { ref: "b", attributes: { label: "Fan" }, secret: ["pin"], children: [{ ref: "a", attributes: {} }] }
      ]
    };
    const result = checkEnvironmentView(environment, view);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => [issue.path, issue.code])).toEqual([
      ["nodes[0].actions", "environment.undeclared_node_action"],
      ["nodes[1].secret", "environment.secret_not_on_node"],
      ["nodes[1].children[0]", "environment.duplicate_ref"]
    ]);
  });
});
