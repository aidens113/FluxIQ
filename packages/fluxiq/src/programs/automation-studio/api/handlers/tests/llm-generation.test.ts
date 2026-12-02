// Covers handlers/llm-generation.ts: the words a build starts from. The build, its cancellation,
// readiness and failure readers are FluxNode runs and have no program endpoint (t1114).

import { describe, expect, it, vi } from "vitest";

import { GlobalProgramApiRegistry, type ProgramApiActor } from "../../../../_shared/api.ts";

import { AUTOMATION_STUDIO_ENDPOINTS } from "../../../../../api-contracts/automation.ts";
import { registerAutomationStudioApi } from "../index.ts";

describe("Automation Studio build words API", () => {
  it("saves a bounded generation instruction with the authenticated session", async () => {
    const saveFlowGenerationInstruction = vi.fn().mockResolvedValue({ instructionId: "instruction.exploration.one", status: "active", updatedAt: 7 });
    const registry = new GlobalProgramApiRegistry();
    registerAutomationStudioApi(registry, { saveFlowGenerationInstruction } as any);
    const actor: ProgramApiActor = { sessionId: "session.one", userId: "user.one", roleId: "admin", permissions: ["flows.write"] };
    const response = await registry.call({
      programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.saveFlowGenerationInstruction, scope: {}, actor,
      payload: { projectId: "project.one", flowId: "flow.blank", authSessionId: "session.one", instruction: "Inspect evidence and build the Flow." }
    });
    expect(saveFlowGenerationInstruction).toHaveBeenCalledWith({ projectId: "project.one", flowId: "flow.blank", instruction: "Inspect evidence and build the Flow." });
    expect(response).toEqual({ ok: true, payload: { instruction: { instructionId: "instruction.exploration.one", status: "active", updatedAt: 7 } } });
    await expect(registry.call({ programId: "automation-studio", endpoint: AUTOMATION_STUDIO_ENDPOINTS.saveFlowGenerationInstruction, scope: {}, actor, payload: { projectId: "project.one", flowId: "flow.blank", authSessionId: "session.other", instruction: "x" } })).resolves.toMatchObject({ ok: false, error: "Authorization session mismatch." });
  });

  it("registers no endpoint that starts, stops or reads a build or a run outside FluxNodes", () => {
    const registry = new GlobalProgramApiRegistry();
    registerAutomationStudioApi(registry, {} as any);
    const removed = ["generate-flow-bootstrap-adaptation", "cancel-flow-bootstrap", "get-flow-bootstrap-generation-readiness", "get-flow-bootstrap-failure", "run-runtime-session", "start-runtime-session", "cancel-runtime-session", "pause-runtime-session", "resume-runtime-session", "get-runtime-run-control", "run-project-part", "replay-policy-against-recording"];
    const names = new Set(registry.endpoints().filter((entry) => entry.programId === "automation-studio").map((entry) => entry.endpoint));
    for (const endpoint of removed) expect(names.has(endpoint), endpoint).toBe(false);
    expect(names.has("save-flow-generation-instruction")).toBe(true);
  });
});
