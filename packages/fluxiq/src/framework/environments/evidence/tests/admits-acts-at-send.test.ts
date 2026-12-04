// Which of an environment's calls ask Core to admit their act where they send it, and that what they ask reaches them.

import { describe, expect, it, vi } from "vitest";
import type { AutomationStudioLlmActAdmission } from "../../../../runtime/llm/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID } from "../../../../runtime/llm/index.ts";
import { kioskContext } from "../../tests/kiosk-context.ts";
import type { EnvironmentNodeCallScope } from "../run-node/index.ts";
import { environmentEvidenceRuntime, environmentSystemInstructions } from "../index.ts";

const ran = vi.hoisted(() => [] as unknown[]);
vi.mock("../run-node/index.ts", async (original) => ({
  ...await original<typeof import("../run-node/index.ts")>(),
  runEnvironmentNodeCall: async (_context: unknown, scope: EnvironmentNodeCallScope) => {
    ran.push(scope.admitAct);
    return { kind: "llm_evidence_tool_execution", evidence: { ok: true }, effectApplied: false };
  }
}));

function runtime() {
  const context = kioskContext();
  return environmentEvidenceRuntime(context, environmentSystemInstructions(context.environment));
}

describe("an environment's calls", () => {
  it("are admitted where they are sent when they run one of its actions, whatever else they carry, and no other call is", () => {
    const { admitsActsAtSend } = runtime();
    const asks = (toolId: string, value: Parameters<NonNullable<typeof admitsActsAtSend>>[0]["value"]) => admitsActsAtSend!({ toolId, value });
    expect(asks(AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, { node: "kiosk.pay", parameters: {} })).toBe(true);
    expect(asks(AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, { node: "kiosk.tap", parameters: {}, replay: "step" })).toBe(true);
    expect(asks(AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, { node: "other.tap", parameters: {} })).toBe(false);
    expect(asks(AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, {})).toBe(false);
    expect(asks("core.show_more", { node: "kiosk.tap" })).toBe(false);
  });

  it("carry the admission they were given to where they run", async () => {
    const admitAct: AutomationStudioLlmActAdmission = async () => ({ admitted: true });
    const call = { projectId: "project.kiosk", flowId: "flow.kiosk", callId: "call.1", toolId: AUTOMATION_STUDIO_LLM_RUN_NODE_TOOL_ID, value: { node: "kiosk.tap", parameters: {}, consequences: [] }, permission: async () => ({ permitted: true as const }) };
    await runtime().executeTool({ ...call, admitAct });
    await runtime().executeTool(call);
    expect(ran).toEqual([admitAct, undefined]);
  });
});
