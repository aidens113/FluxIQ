// Notes that a chat thread holds the run's Flow (t1114 I-2 `context.conversationId`) before its attempt starts
// (`../../answer-first/attempt-store/locator.ts`, `noteConversation`), so the thread lists the attempt from its first
// saved row. The chat's own work sends its thread here as a FluxNode run's context (`runtime/conversations/fluxnodes/`). A note not written costs the thread its card, never
// the task: the answer says whether it was written, and the run goes on either way.

import type { AutomationStudioService } from "../../../service.ts";

export async function fluxNodeNoteConversation(service: AutomationStudioService, projectId: string, conversationId: string, flowId: string): Promise<boolean> {
  try {
    const { automationStudioAnswerFirstAttemptStoreOf } = await import("../../answer-first/attempt-store/index.ts");
    const store = automationStudioAnswerFirstAttemptStoreOf(service, { paths: service.projectPaths, flows: service.flowPaths, projects: service.projects });
    await store.locator.noteConversation(projectId, conversationId, flowId);
    return true;
  } catch {
    return false;
  }
}
