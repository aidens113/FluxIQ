// The round's executor with `core.run_offline` answered by the attempt (`./tool-call.ts`) and every
// other call passed on (t1114, I-7).

import { AUTOMATION_STUDIO_LLM_RUN_OFFLINE_TOOL_ID, type AutomationStudioLlmEvidenceLoopInput } from "../../../../../runtime/llm/index.ts";
import { automationStudioFlowRecordingNoteInputs } from "../../flow-recordings/index.ts";
import { automationStudioAnswerFirstOfflineToolCall } from "./tool-call.ts";

type Execute = AutomationStudioLlmEvidenceLoopInput["executeTool"];

export function automationStudioAnswerFirstOfflineExecutor(run: Parameters<typeof automationStudioAnswerFirstOfflineToolCall>[0], next: Execute): Execute {
  if (run.input.offline) automationStudioFlowRecordingNoteInputs(run.input.offline, run.input.caller?.inputs);
  return (async (call) => call.toolId === AUTOMATION_STUDIO_LLM_RUN_OFFLINE_TOOL_ID
    ? automationStudioAnswerFirstOfflineToolCall(run, { callId: call.callId, toolId: call.toolId, value: call.value })
    : next(call)) as Execute;
}
