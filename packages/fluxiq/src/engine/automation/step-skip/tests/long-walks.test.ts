// A guarded group and a recovery chain are found however many steps they hold: the walks end by never visiting a step
// twice, not at 32 steps (t1131).
import { describe, expect, it } from "vitest";
import type { AutomationStudioFlowDocument } from "../../tests/fixture-contracts.ts";
import type { AutomationStudioFlowNode } from "../../../../flows/executable/graph/index.ts";
import { automationStudioOptionalStepGuardedGroup } from "../guarded-group.ts";
import { automationStudioStepRecoveryChain } from "../recovery-chain.ts";

const edge = (sourceNodeId: string, sourcePortId: string, targetNodeId: string) => ({ id: `${sourceNodeId}.${sourcePortId}`, sourceNodeId, sourcePortId, targetNodeId, targetPortId: "in" });
const step = (id: string): AutomationStudioFlowNode => ({ id, definitionId: "builtin.timing.wait", parameterValues: { duration: 1, unit: "seconds" } });
const merge = (id: string): AutomationStudioFlowNode => ({ id, definitionId: "builtin.control.merge", parameterValues: { mergeMode: "first" } });

const LENGTH = 40;
const chain = Array.from({ length: LENGTH }, (_, index) => `s${index + 1}`);
const chainEdges = chain.map((id, index) => edge(id, "success", chain[index + 1] ?? "join"));

describe("a walk longer than 32 steps", () => {
  it("finds a guarded group of 40 steps", () => {
    const flow: Pick<AutomationStudioFlowDocument, "nodes" | "edges"> = {
      nodes: [step("notice"), ...chain.map(step), merge("join")],
      edges: [edge("notice", "failed", "join"), edge("notice", "success", "s1"), ...chainEdges]
    };
    expect(automationStudioOptionalStepGuardedGroup(flow, flow.nodes[0]!)).toEqual({ join: "join", steps: chain });
  });

  it("finds a recovery chain of 40 steps", () => {
    const flow: Pick<AutomationStudioFlowDocument, "nodes" | "edges"> = {
      nodes: [step("press"), ...chain.map(step), merge("join")],
      edges: [edge("press", "success", "join"), edge("press", "failed", "s1"), ...chainEdges]
    };
    expect(automationStudioStepRecoveryChain(flow, flow.nodes[0]!)).toEqual({ join: "join", steps: chain });
  });

  it("still ends on a cycle, by refusing a revisit", () => {
    const flow: Pick<AutomationStudioFlowDocument, "nodes" | "edges"> = {
      nodes: [step("notice"), step("a"), step("b"), merge("join")],
      edges: [edge("notice", "failed", "join"), edge("notice", "success", "a"), edge("a", "success", "b"), edge("b", "success", "a")]
    };
    expect(automationStudioOptionalStepGuardedGroup(flow, flow.nodes[0]!)).toBeUndefined();
  });
});
