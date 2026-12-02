// `core.run_offline` beside the round's tools (t1114, I-7): offered in every round of every
// attempt whose offline engine is on, whatever the client or environment, and answered by the
// attempt (`./executor.ts`). With the engine off, or a domain that gives it no way to read a
// recording, it is not offered: nothing could answer it.

import { AUTOMATION_STUDIO_LLM_RUN_OFFLINE_TOOL_ID, automationStudioLlmRunOfflineTool, type AutomationStudioLlmEvidenceTool } from "../../../../../runtime/llm/index.ts";
import type { AutomationStudioAnswerFirstOfflineInput } from "../../flow-recordings/index.ts";

/** The round's tools with the offline tool after them, where the engine is on and they do not already offer one under its id. */
export function automationStudioAnswerFirstOfflineTools(tools: readonly AutomationStudioLlmEvidenceTool[], offline: AutomationStudioAnswerFirstOfflineInput | undefined): AutomationStudioLlmEvidenceTool[] {
  if (offline?.settings.offlineEngine.value !== true || offline.traceStateDomain === undefined || tools.some((tool) => tool.toolId === AUTOMATION_STUDIO_LLM_RUN_OFFLINE_TOOL_ID)) return [...tools];
  return [...tools, automationStudioLlmRunOfflineTool()];
}
