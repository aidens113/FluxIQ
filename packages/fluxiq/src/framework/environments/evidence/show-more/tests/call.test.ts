import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../../../core/index.ts";
import type { AutomationStudioActionPermissionCheck } from "../../../../../runtime/action-permission-requests/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, type AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { ticketResult } from "../../../data/tests/ticket-data.ts";
import { kioskContext } from "../../../tests/kiosk-context.ts";
import { paymentScreen } from "../../../tests/made-up-environment.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../../index.ts";

const SCOPE = { projectId: "project.kiosk", flowId: "flow.kiosk" };
const permitted: AutomationStudioActionPermissionCheck = async () => ({ permitted: true });

describe("core.show_more unknown_run", () => {
  it("explains that core.show_more only pages captured data runs (rows-N), never a view group like top", async () => {
    const context = kioskContext();
    context.client.sendView(paymentScreen());
    const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
    await runtime.executeTool({ ...SCOPE, callId: "initial.core.show_more", toolId: "core.show_more", value: {}, permission: permitted });

    const refused = (await runtime.executeTool({
      ...SCOPE,
      callId: "verify.1",
      toolId: "core.show_more",
      value: { run: "top", startIndex: 0, endIndexExclusive: 6 },
      permission: permitted
    })) as AutomationStudioLlmEvidenceToolExecutionResult;

    expect(refused.resultCode).toBe("core.show_more.unknown_run");
    expect(refused.evidence).toMatchObject({ ok: false, code: "core.show_more.unknown_run" });
    const message = String((refused.evidence as JsonObject).message);
    expect(message).toContain('There is no collapsed run "top"');
    expect(message).toContain("rows-N");
    expect(message).toContain('group like "top"');
  });

  it("still pages captured data runs (rows-N) cleanly", async () => {
    const context = kioskContext();
    context.client.sendView(paymentScreen());
    context.client.answer = () => ({ status: "succeeded", payload: { data: ticketResult(10) as unknown as JsonValue } });
    const runtime = environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
    await runtime.executeTool({ ...SCOPE, callId: "initial.core.show_more", toolId: "core.show_more", value: {}, permission: permitted });
    const read = (await runtime.executeTool({
      ...SCOPE,
      callId: "read.1",
      toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID,
      value: { node: "kiosk.read", parameters: {}, consequences: [] },
      permission: permitted
    })) as AutomationStudioLlmEvidenceToolExecutionResult;
    const runId = String(((read.evidence as JsonObject).data as JsonObject).run);
    expect(runId).toMatch(/^rows-\d+$/u);

    const shown = (await runtime.executeTool({
      ...SCOPE,
      callId: "more.1",
      toolId: "core.show_more",
      value: { run: runId, startIndex: 5, endIndexExclusive: 8 },
      permission: permitted
    })) as AutomationStudioLlmEvidenceToolExecutionResult;

    expect(shown.resultCode).toBe("core.show_more.shown");
    expect(((shown.evidence as JsonObject).rows as unknown[]).length).toBe(3);
  });
});
