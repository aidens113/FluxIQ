import { describe, expect, it } from "vitest";
import type { AutomationStudioService } from "../../../../../framework/automation-service/index.ts";
import { outlineOfStoredFlow } from "../outline-of.ts";

// A step or route that runs a Subflow is named from that Subflow, read by its id: the name was once looked up among the
// first hundred Subflow summaries only, so a Flow with more left its later routes unnamed (t1131).
describe("the outline of a stored Flow", () => {
  it("names a route's Subflow however many Subflows the Flow has", async () => {
    const subflows = new Map(Array.from({ length: 150 }, (_, index) => [`subflow.${index}`, { subflowId: `subflow.${index}`, name: `Part ${index}` }]));
    const rule = { schemaVersion: "0.1" as const, ruleId: "rule.late", routerId: "router", name: "Late page", target: { kind: "subflow" as const, subflowId: "subflow.149" }, order: 1, status: "active" as const, createdAt: 0, updatedAt: 0 };
    const service = {
      getFlow: async () => ({ name: "Flow", interface: undefined }),
      getFlowRouter: async () => ({ rules: [rule], fallback: { kind: "fail" } }),
      getFlowSubflow: async (_projectId: string, _flowId: string, subflowId: string) => subflows.get(subflowId) ?? null
    } as unknown as AutomationStudioService;
    const outline = await outlineOfStoredFlow(service, "project", "flow", { nodes: [], edges: [] });
    expect(JSON.stringify(outline)).toContain("Run Flow ▸ Part 149");
  });
});
