// `core.run_offline` as a loop offers it (t1114): the Flow drafted so far, or a range of its
// steps, run in the offline engine against every recording kept for the Flow. Nothing reaches
// the target and no model is called: the recordings answer every command the run sends. Its
// answer is per recording and per step (passed, failed and why, the rows a step put out, not
// covered). It can also mark a recording replaced by a newer one of the same place.
//
// It observes nothing on the target and changes nothing there, so it is never a step of the
// draft (`../../evidence-loop.ts`). Its words name a Flow, steps, recordings and rows, never a
// page, a site or a task: the guidance a model is given never mirrors a scenario (AGENTS.md).
// The attempt answers it (`framework/automation-service/service/answer-first/attempt/offline-engine/`).

import type { AutomationStudioLlmEvidenceTool } from "../../evidence-loop/index.ts";
import { AUTOMATION_STUDIO_LLM_RUN_OFFLINE_TOOL_ID } from "./tool-id.ts";

const DESCRIPTION = [
  "Run the Flow drafted so far in the offline engine, against every recording kept for this Flow: the recordings answer each command exactly as they were answered when recorded, so nothing is done for real and no model is called. It costs nothing beyond this call.",
  "The answer says, for each recording, whether the Flow fits it, and step by step which steps passed, which failed and why, the rows each step put out, and which steps the recording does not cover.",
  "from and to (step numbers) limit the answer to those steps; the run still starts at the first step and stops after to, since later steps start where earlier ones left off.",
  "Fix a failed step by editing the draft, then run it again. A recording the Flow cannot cover is not a failure to fix.",
  "replace {old, new, why}: mark recording old replaced by the newer recording new of the same place, when old shows a state that no longer exists; old is deleted and why is kept beside the Flow."
].join(" ");

/** A fresh copy each time, so no loop can change what the next one offers. */
export function automationStudioLlmRunOfflineTool(): AutomationStudioLlmEvidenceTool {
  return {
    toolId: AUTOMATION_STUDIO_LLM_RUN_OFFLINE_TOOL_ID,
    description: DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "integer", minimum: 1, description: "The first step whose outcome is answered; absent, the first." },
        to: { type: "integer", minimum: 1, description: "The last step run and answered; absent, the last." },
        replace: {
          type: "object",
          properties: {
            old: { type: "string", maxLength: 200, description: "The recording that is out of date." },
            new: { type: "string", maxLength: 200, description: "The newer recording of the same place that replaces it." },
            why: { type: "string", maxLength: 500 }
          },
          required: ["old", "new", "why"],
          additionalProperties: false
        }
      },
      additionalProperties: false
    },
    effect: "observe"
  };
}
