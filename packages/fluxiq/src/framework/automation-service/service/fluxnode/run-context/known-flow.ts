// The Flow a words-keyed task already lives under in its home project (t1114 I-2): the same lookup the chat's
// known-task shortcut makes (`../../answer-first/route/known-flow.ts`), with the run's goal as the typed words
// and its start as the page, so a FluxNode registered for a task the chat saved takes that Flow and its task
// memory instead of a blank one. A task memory that cannot be read is thrown, never read as no Flow: the run
// is refused in words (`../target-of.ts`) rather than starting a blank Flow beside the task's own.

import type { AutomationStudioService } from "../../../service.ts";

export async function fluxNodeKnownFlow(service: AutomationStudioService, projectId: string, words: string, startLocation: string | undefined): Promise<string | undefined> {
  const { automationStudioAnswerFirstKnownFlow } = await import("../../answer-first/route/index.ts");
  return await automationStudioAnswerFirstKnownFlow(service, { paths: service.projectPaths, projects: service.projects }, { projectId, instructionText: words, startLocation });
}
