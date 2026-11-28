import { expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { automationStudioFlowBootstrapActionPermissions } from "../../../flow-authoring/bootstrap/index.ts";
import { runAutomationStudioLlmEvidenceLoop } from "../../evidence-loop.ts";
import { automationStudioLlmRunNodeTool } from "../../node-tools/index.ts";

it("continues benign node actions through the production permission wrapper with actual receipt IDs", async () => {
  let revision = 0;
  const dispatched: string[] = [];
  const permission = automationStudioFlowBootstrapActionPermissions({
    permittedConsequences: [], instructionIds: [], authoringMode: "candidate",
    executeTool: async ({ callId, value, permission: check }) => {
      const observes = value.node === "isolated.capture";
      const verdict = await check!({
        consequences: [], effect: observes ? "observe" : "mutate",
        actionEffect: observes ? { effectClass: "observe", permissionConsequences: [] } : { effectClass: "state", permissionConsequences: [], repeatSafe: true },
        control: { name: "Choice", kind: "control" }, verb: observes ? "read" : "enter"
      });
      expect(verdict.permitted).toBe(true);
      if (!observes) dispatched.push(callId);
      return { kind: "llm_evidence_tool_execution", evidence: { ok: true, view: { revision: revision++ } }, effectApplied: !observes,
        draft: { actionId: String(value.node), input: value, effect: observes ? "observe" : "mutate", proposes: !observes } };
    }
  });
  const tool = automationStudioLlmRunNodeTool({ nodeIds: ["isolated.capture", "isolated.enter"], initial: { node: "isolated.capture", parameters: {}, consequences: [] } })!;
  const call = (callId: string, text: string) => ({ kind: "tool_call", callId, toolId: "core.run_node", input: { node: "isolated.enter", parameters: { text }, consequences: [] } });
  const decide = vi.fn()
    .mockResolvedValueOnce(call("step.1", "first"))
    .mockResolvedValueOnce({ kind: "action_batch", actions: [call("step.1", "second"), call("step.2", "third")] })
    .mockResolvedValueOnce({ kind: "complete", result: {} });
  const continuation = vi.fn(() => ({ ok: true as const }));
  const result = await runAutomationStudioLlmEvidenceLoop({
    tools: [tool], decide, executeTool: permission.executeTool, dryRun: false, observedStateKeys: ["view"],
    validateActionContinuation: continuation, actionContinuationScope: { projectId: "project", flowId: "flow" }
  });
  expect(result.ok).toBe(true);
  expect(dispatched).toEqual(["step.1", "step.1.2", "step.2"]);
  expect(continuation).toHaveBeenCalledTimes(1);
  expect(permission.declarations().filter((entry) => entry.action.kind === "exploration_step").map((entry) => entry.action)).toMatchObject([
    { kind: "exploration_step", id: "core.run_node", ref: "initial.core.run_node" },
    { kind: "exploration_step", id: "core.run_node", ref: "step.1" },
    { kind: "exploration_step", id: "core.run_node", ref: "step.1.2" },
    { kind: "exploration_step", id: "core.run_node", ref: "step.2" }
  ]);
  const shown = decide.mock.calls[2]![0] as { evidence: { toolId: string; value: JsonObject }[] };
  expect(shown.evidence.find((entry) => entry.toolId === "core.action_batch")?.value).toMatchObject({ status: "completed", skipped: [] });
});
