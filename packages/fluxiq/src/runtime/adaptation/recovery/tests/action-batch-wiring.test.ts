import { expect, it, vi } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { automationStudioHarnessOptionRegistry, type AutomationStudioLlmEvidenceLoopInput } from "../../../llm/index.ts";
import { resolveAutomationStudioExplorationBudget, runAutomationStudioRuntimeExploration } from "../index.ts";

it("forwards registry authority and raw observations through the actual recovery loop", async () => {
  let revision = 0;
  const continuation = vi.fn<NonNullable<AutomationStudioLlmEvidenceLoopInput["validateActionContinuation"]>>(() => ({ ok: true }));
  const registry = automationStudioHarnessOptionRegistry({ binding: {
    domainId: "isolated", deniedEvidenceKeys: [], observedStateKeys: ["view"], validateActionContinuation: continuation,
    tools: [{ toolId: "isolated.read", description: "Read complete records.", effect: "observe", batchable: true, inputSchema: { type: "object" }, initialObservation: { input: { initial: true } } }],
    executeTool: async () => ({ kind: "llm_evidence_tool_execution", evidence: { ok: true, view: { revision: revision++ } }, effectApplied: false, draft: { actionId: "isolated.read", effect: "observe", proposes: true } })
  } });
  const actions = [1, 2].map((ordinal) => ({ kind: "tool_call", callId: `read.${ordinal}`, toolId: "isolated.read", input: { ordinal } }));
  let turn = 0;
  const result = await runAutomationStudioRuntimeExploration({
    loop: registry.evidenceLoopBinding({ projectId: "project", flowId: "flow" }, { scope: { kind: "global" }, allowSideEffectsWithoutPolicy: true }),
    actionContinuationScope: { projectId: "project", flowId: "flow" }, budget: resolveAutomationStudioExplorationBudget({ maxDurationMs: 60_000 }),
    decide: async () => ++turn === 1 ? { kind: "action_batch", actions } : { kind: "complete", result: {} }
  });
  expect(result.actions).toBe(3);
  expect(continuation).toHaveBeenCalledTimes(1);
  expect(continuation).toHaveBeenCalledWith({ projectId: "project", flowId: "flow", remaining: [{ toolId: "isolated.read", input: { ordinal: 2 } }], before: { ok: true, view: { revision: 0 } }, after: { ok: true, view: { revision: 1 } } });
  expect((continuation.mock.calls[0]![0].after as JsonObject)).not.toHaveProperty("kind");
});
