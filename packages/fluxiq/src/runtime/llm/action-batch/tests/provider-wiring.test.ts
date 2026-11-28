import { describe, expect, it, vi } from "vitest";
import { runAutomationStudioLlmEvidenceLoop } from "../../evidence-loop.ts";
import { runAutomationStudioLlmHarness, type AutomationStudioLlmProvider } from "../../harness/index.ts";
import { validateAutomationStudioLlmTaskRequest } from "../../provider-task/index.ts";

describe("direct executable host batches through the actual harness", () => {
  it("keeps admission across packet cloning without publishing the registry capability", async () => {
    const completionSchema = { type: "object", additionalProperties: false, required: ["done"], properties: { done: { type: "boolean" } } };
    const actions = ["one", "two"].map((target, index) => ({ kind: "tool_call" as const, callId: `c${index + 1}`, toolId: "host.read", input: { target } }));
    const requests: string[] = [];
    const provider: AutomationStudioLlmProvider = {
      metadata: { provider: "mock", model: "isolated" },
      runTask: async (request) => {
        validateAutomationStudioLlmTaskRequest(request);
        requests.push(JSON.stringify(request));
        return { response: { kind: "evidence_tool_decision", summary: "Read complete records.", decision: requests.length === 1 ? { kind: "action_batch", actions } : { kind: "complete", result: { done: true } } } };
      }
    };
    const executeTool = vi.fn(async () => ({ ok: true, view: { source: "trusted", rows: [1, 2, 3] } }));
    const result = await runAutomationStudioLlmEvidenceLoop({
      tools: [{ toolId: "host.read", description: "Read complete records.", effect: "observe", batchable: true, inputSchema: { type: "object" }, initialObservation: { input: { seed: true } } }],
      executeTool, observedStateKeys: ["view"], completionSchema, validateActionContinuation: () => ({ ok: true }), actionContinuationScope: { projectId: "project", flowId: "flow" },
      decide: async (decision) => {
        const answer = await runAutomationStudioLlmHarness({ projectId: "project", flowId: "flow", instructions: [], deniedEvidenceKeys: [], taskKind: "evidence_tool_decision", provider,
          evidenceLoop: { ...decision, evidence: [...decision.evidence], completionSchema }
        });
        if (!answer.ok || answer.response?.kind !== "evidence_tool_decision") throw new Error(JSON.stringify(answer.diagnostics));
        return answer.response.decision;
      }
    });
    expect(result.ok).toBe(true);
    expect(executeTool).toHaveBeenCalledTimes(3);
    expect(requests).toHaveLength(2);
    expect(requests.every((request) => !request.includes("batchable"))).toBe(true);
  });
});
