// The words a build starts from. The build itself is a FluxNode run and has no
// endpoint here (t1114: FluxNodes are the only way to use FluxIQ Core): the
// generation, its cancellation, readiness and failure readers went with it, and
// so did running a task again and carrying an attempt on: a client starts those
// as FluxNode runs (start by name, or resume with added budget).

import { endpointResource } from "../../../_shared/iam/index.ts";
import { AUTOMATION_STUDIO_ENDPOINTS } from "../../../../api-contracts/automation.ts";
import type { AutomationStudioApiDependencies } from "./dependencies.ts";

export function registerLlmGenerationEndpoints(dependencies: AutomationStudioApiDependencies): void {
  const { registry, service } = dependencies;
  registry.register({
    programId: "automation-studio",
    endpoint: AUTOMATION_STUDIO_ENDPOINTS.saveFlowGenerationInstruction, assistant: { hidden: "Sent by the build screen with the caller's sign-in session id to store the words a build starts from; a person gives them in chat." },
    permission: "flows.write",
    classification: "authoring",
    action: "studio:SaveFlowGenerationInstruction",
    accessLevel: "Write",
    resource: endpointResource.projectChild("flow", "flowId"),
    handler: async (request) => {
      if (!request.actor) return { ok: false, error: "Flow generation instruction is unavailable." };
      const payload = request.payload && typeof request.payload === "object" && !Array.isArray(request.payload)
        ? request.payload as Record<string, unknown> : {};
      if (Object.keys(payload).some((key) => !["projectId", "flowId", "authSessionId", "instruction", "linkedRecordingIds", "instructionSource", "instructionId"].includes(key))) return { ok: false, error: "Flow generation instruction request contains unsupported fields." };
      if (payload.authSessionId !== request.actor.sessionId) return { ok: false, error: "Authorization session mismatch." };
      const instruction = typeof payload.instruction === "string" ? payload.instruction.trim() : "";
      if (!instruction || instruction.length > 4_000) return { ok: false, error: "Flow generation instruction must contain 1 to 4,000 characters." };
      const saved = await service.saveFlowGenerationInstruction({ projectId: String(payload.projectId ?? ""), flowId: String(payload.flowId ?? ""), instruction, ...(typeof payload.instructionId === "string" ? { instructionId: payload.instructionId } : {}), ...(payload.linkedRecordingIds !== undefined ? { linkedRecordingIds: payload.linkedRecordingIds as string[] } : {}), ...(payload.instructionSource === "conversation_argument" ? { instructionSource: "conversation_argument" as const } : {}) });
      return { ok: true, payload: { instruction: { instructionId: saved.instructionId, status: saved.status, updatedAt: saved.updatedAt } } };
    }
  });
}
