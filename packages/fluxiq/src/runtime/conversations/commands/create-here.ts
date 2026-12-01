// "Automate this": the task the person describes, done from the page they have open, as one FluxNode run
// (t1114 I-5): FluxNodes are the only way work reaches Core, and the chat wraps one.
//
// What it should do is the person's own message, as written (`./argument.ts`, t349): the chat model decides
// that the task is done, never what it is told. The run is the task's own FluxNode, `chat.<words key>`
// (`../fluxnodes/`), homed in the person's project and keyed by its words, so it explores and saves a Flow the
// first time and replays it afterwards. A task done before (`./answer-first/known-flow.ts`) starts by that name,
// with the FluxNode's registered spec: the known-task shortcut sends such words here with no model call
// (`../instructions/known-task.ts`), and nothing here calls one either.

import { automationStudioConversationAttachedRecordingProblem } from "../attached-recording/index.ts";
import { automationStudioConversationFluxNodeName } from "../fluxnodes/index.ts";
import { AUTOMATION_STUDIO_CONVERSATION_ATTEMPT_SUMMARY, automationStudioConversationAttemptAnnounce, automationStudioConversationKnownFlow } from "./answer-first/index.ts";
import { automationStudioConversationCommandInstruction } from "./argument.ts";
import type { AutomationStudioConversationCommand } from "./command.ts";
import { automationStudioConversationFluxNodeWork } from "./fluxnode-work.ts";
import { automationStudioConversationCommandProgress } from "./progress.ts";

const TITLE = "Create an automation here";

export const AUTOMATION_STUDIO_CONVERSATION_CREATE_HERE: AutomationStudioConversationCommand = {
  background: true,
  startsRun: true,
  capability: {
    id: "flow.createHere",
    title: TITLE,
    summary: AUTOMATION_STUDIO_CONVERSATION_ATTEMPT_SUMMARY,
    group: "Flows",
    control: "",
    arguments: [
      { name: "instruction", describe: "What the automation should do. Core saves the person's own message as written in its place; this is used only when no message from the person started the request.", required: true }
    ],
    phrases: ["automate this", "automate this page", "create an automation", "make a flow for this page", "build me a flow that", "create a flow that"],
    consequences: ["create_new"],
    reauthorizes: false
  },
  announce: ({ place }) => automationStudioConversationAttemptAnnounce(place),
  async run(context, args) {
    const progress = automationStudioConversationCommandProgress(TITLE);
    const said = await automationStudioConversationCommandInstruction(context, AUTOMATION_STUDIO_CONVERSATION_CREATE_HERE.capability, args, "instruction");
    if (!said) return progress.failed("I was not told what the automation should do");
    progress.carry({ instructionFrom: said.from });

    // A recording the person attached is checked before anything starts (`../attached-recording/`).
    const recordingId = context.attachedRecordingId;
    const recordingProblem = recordingId ? await automationStudioConversationAttachedRecordingProblem(context, recordingId) : null;
    if (recordingProblem) return progress.failed(recordingProblem);

    // A task done before already has a FluxNode in this project, and starts by its name.
    const known = await automationStudioConversationKnownFlow(context, said.text);
    const name = known !== undefined && context.startLocation ? automationStudioConversationFluxNodeName.ofWords(said.text, context.startLocation) : undefined;
    return await automationStudioConversationFluxNodeWork(context, progress, { ...(name === undefined ? {} : { name }), words: said.text, startLocation: context.startLocation });
  }
};
