// "Run it": a saved Flow, run for real, as a run of its FluxNode (t1114 I-5).
//
// The Flow runs as its FluxNode, which the FluxNode service resolves the one way every client gets it
// (`../fluxnodes/flow-task.ts`, `service/fluxnode/by-flow/`). The run replays the saved Flow -- no model call where every
// step still works -- repairs it live where one does not, and always ends with the result, its budget, a Stop
// or a person's turn. The person's key pays for what it calls.

import { automationStudioConversationFlowTask } from "../fluxnodes/index.ts";
import { automationStudioConversationCommandText } from "./argument.ts";
import type { AutomationStudioConversationCommand } from "./command.ts";
import { automationStudioConversationFluxNodeWork } from "./fluxnode-work.ts";
import { automationStudioConversationCommandProgress } from "./progress.ts";

const TITLE = "Run a Flow";

export const AUTOMATION_STUDIO_CONVERSATION_RUN_FLOW: AutomationStudioConversationCommand = {
  background: true,
  startsRun: true,
  capability: {
    id: "run.execute",
    title: TITLE,
    summary: "Runs the Flow for real and reports what came back.",
    group: "Running",
    control: "Run",
    arguments: [{ name: "flowId", describe: "The Flow to run.", required: true }],
    phrases: ["run it", "run the flow", "go", "start it", "execute the flow", "try it"],
    consequences: ["create_new"],
    reauthorizes: false
  },
  announce: ({ flowName }) => `Running ${flowName ? `"${flowName}"` : "the Flow"} now. I'll say here how it went.`,
  async run(context, args) {
    const progress = automationStudioConversationCommandProgress(TITLE);
    const flowId = automationStudioConversationCommandText(args, "flowId");
    if (!flowId) return progress.failed("I could not tell which Flow to run");
    progress.carry({ flowId });
    return await automationStudioConversationFluxNodeWork(context, progress, automationStudioConversationFlowTask(context, flowId));
  }
};
