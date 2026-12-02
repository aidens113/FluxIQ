// "Try it on the website": the task a Flow is for, done again live, as one FluxNode run (t1114 I-5).
//
// The chat model decides whether the goal changed; what is run is then the person's own message, as written
// (`./argument.ts`, t349), from the page they have open. A message that only asks to build ("build it again",
// "try it on the website") states no goal (`../instructions/says-what-to-do.ts`), so the Flow itself runs as its
// FluxNode, which the FluxNode service resolves (`../fluxnodes/flow-task.ts`).

import { automationStudioConversationFlowTask } from "../fluxnodes/index.ts";
import { AUTOMATION_STUDIO_CONVERSATION_ATTEMPT_SUMMARY, automationStudioConversationAttemptAnnounce } from "./answer-first/index.ts";
import { automationStudioConversationCommandInstruction, automationStudioConversationCommandText } from "./argument.ts";
import type { AutomationStudioConversationCommand } from "./command.ts";
import { automationStudioConversationFluxNodeWork } from "./fluxnode-work.ts";
import { automationStudioConversationCommandProgress } from "./progress.ts";

const TITLE = "Build the Flow by exploring the site";

export const AUTOMATION_STUDIO_CONVERSATION_EXPLORE: AutomationStudioConversationCommand = {
  background: true,
  startsRun: true,
  capability: {
    id: "flow.explore",
    title: TITLE,
    summary: AUTOMATION_STUDIO_CONVERSATION_ATTEMPT_SUMMARY,
    group: "Flows",
    control: "Explore and build",
    arguments: [
      { name: "flowId", describe: "The Flow it is about.", required: true },
      { name: "instruction", describe: "Give it only when the person's message states a genuinely changed goal: Core then runs the person's own message as written as the goal, and uses these words only when no message from the person started the request. Omit it to run the Flow's saved goal.", required: false }
    ],
    phrases: ["explore the site", "try it on the website", "work it out live", "build it by exploring", "continue building it", "finish the unfinished flow", "build it again"],
    consequences: ["modify_existing"],
    reauthorizes: false
  },
  announce: ({ place }) => automationStudioConversationAttemptAnnounce(place),
  async run(context, args) {
    const progress = automationStudioConversationCommandProgress(TITLE);
    const flowId = automationStudioConversationCommandText(args, "flowId");
    if (!flowId) return progress.failed("I could not tell which Flow it is about");
    progress.carry({ flowId });

    // Whether the goal changed is the model's call; the words run are the person's.
    const said = automationStudioConversationCommandText(args, "instruction") ? await automationStudioConversationCommandInstruction(context, AUTOMATION_STUDIO_CONVERSATION_EXPLORE.capability, args, "instruction") : null;
    if (said?.saysWhatToDo) {
      progress.carry({ instructionFrom: said.from });
      return await automationStudioConversationFluxNodeWork(context, progress, { words: said.text, startLocation: context.startLocation });
    }
    return await automationStudioConversationFluxNodeWork(context, progress, automationStudioConversationFlowTask(context, flowId));
  }
};
