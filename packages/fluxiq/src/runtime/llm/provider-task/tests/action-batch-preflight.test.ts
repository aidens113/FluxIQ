import { describe, expect, it } from "vitest";
import { automationStudioLlmActionBatchAdmissionContext } from "../../action-batch/index.ts";
import { buildAutomationStudioLlmEvidenceLoopDecisionSchema } from "../../evidence-loop-decision.ts";
import type { AutomationStudioLlmEvidenceTool } from "../../evidence-loop/index.ts";
import { decisionRequest } from "../../anthropic/tests/fixtures.ts";
import { validateAutomationStudioLlmTaskRequest } from "../index.ts";

const host = (toolId: string): AutomationStudioLlmEvidenceTool => ({ toolId, description: "Read complete host data.", effect: "observe", batchable: true, inputSchema: { type: "object", additionalProperties: false, properties: {} } });
const first = host("host.first"), second = host("host.second");
const tools = [first, second].map(({ batchable: _hostOnly, ...tool }) => tool);

function request(registry: AutomationStudioLlmEvidenceTool[] = [first]) {
  const task = decisionRequest();
  const loop = task.context.evidenceLoop!;
  loop.tools = tools;
  loop.decisionSchema = buildAutomationStudioLlmEvidenceLoopDecisionSchema(tools, loop.completionSchema, loop.canComplete, false, false, registry);
  return task;
}

describe("trusted scoped batch capability at provider preflight", () => {
  it("uses registry capability privately and still checks the complete exact schema", () => {
    const task = request();
    expect(() => validateAutomationStudioLlmTaskRequest(task)).toThrow("LLM evidence loop context is invalid.");
    automationStudioLlmActionBatchAdmissionContext.run(tools, [first], () => {
      expect(() => validateAutomationStudioLlmTaskRequest(structuredClone(task))).not.toThrow();
      const changed = structuredClone(task);
      changed.context.evidenceLoop!.decisionSchema.extra = true;
      expect(() => validateAutomationStudioLlmTaskRequest(changed)).toThrow("LLM evidence loop context is invalid.");
    });
    expect(JSON.stringify(task)).not.toContain("batchable");
    expect(() => validateAutomationStudioLlmTaskRequest(task)).toThrow("LLM evidence loop context is invalid.");
  });

  it("refuses capability forged in serialized metadata or provider-facing tools", () => {
    for (const batchable of [true, false]) {
      const task = request();
      task.metadata = { batchable, batchableToolIds: [first.toolId] };
      expect(() => validateAutomationStudioLlmTaskRequest(task)).toThrow("LLM evidence loop context is invalid.");
      task.context.evidenceLoop!.tools = [{ ...tools[0]!, batchable } as AutomationStudioLlmEvidenceTool, tools[1]!];
      expect(() => validateAutomationStudioLlmTaskRequest(task)).toThrow("LLM evidence loop context is invalid.");
    }
  });

  it("isolates concurrent decisions and restores the outer capability after a nested decision", async () => {
    const a = request([first]), b = request([second]);
    await Promise.all([
      automationStudioLlmActionBatchAdmissionContext.run(tools, [first], async () => {
        await Promise.resolve();
        expect(() => validateAutomationStudioLlmTaskRequest(a)).not.toThrow();
        expect(() => validateAutomationStudioLlmTaskRequest(b)).toThrow();
        await automationStudioLlmActionBatchAdmissionContext.run(tools, [second], async () => {
          await Promise.resolve();
          expect(() => validateAutomationStudioLlmTaskRequest(b)).not.toThrow();
          expect(() => validateAutomationStudioLlmTaskRequest(a)).toThrow();
        });
        expect(() => validateAutomationStudioLlmTaskRequest(a)).not.toThrow();
      }),
      automationStudioLlmActionBatchAdmissionContext.run(tools, [second], async () => {
        await Promise.resolve();
        expect(() => validateAutomationStudioLlmTaskRequest(b)).not.toThrow();
        expect(() => validateAutomationStudioLlmTaskRequest(a)).toThrow();
      })
    ]);
    expect(() => validateAutomationStudioLlmTaskRequest(a)).toThrow();
    expect(() => validateAutomationStudioLlmTaskRequest(b)).toThrow();
  });

  it("carries only capabilities of tools offered by this decision", () => {
    automationStudioLlmActionBatchAdmissionContext.run([tools[0]!], [first, second], () => {
      expect(() => validateAutomationStudioLlmTaskRequest(request([first]))).not.toThrow();
      expect(() => validateAutomationStudioLlmTaskRequest(request([first, second]))).toThrow();
    });
  });
});
