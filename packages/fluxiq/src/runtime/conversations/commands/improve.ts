// "It should also ...": what a Flow should do differently, then a run of that Flow's FluxNode with it
// (t1114 I-5, D7).
//
// What the person said -- their own message, as written, never the chat model's rewording (`./argument.ts`,
// t349) -- is saved on the Flow as a required instruction, and the Flow runs as its FluxNode (`../fluxnodes/
// flow-task.ts`). Its saved Flow no longer fits what it is told, so the run repairs it live from where it stops
// fitting, and keeps what passes. The instruction is the Flow's, not the task's goal: it is not tagged as a
// generation goal, because a Flow holding two goals would name another task (`answer-first/attempt/
// task-words.ts`) and the run would no longer find the Flow it is improving.

import { automationStudioConversationFlowTask } from "../fluxnodes/index.ts";
import { AUTOMATION_STUDIO_CONVERSATION_ARGUMENT_WORDS, automationStudioConversationCommandInstruction, automationStudioConversationCommandText } from "./argument.ts";
import type { AutomationStudioConversationCommand } from "./command.ts";
import { automationStudioConversationFluxNodeWork } from "./fluxnode-work.ts";
import { automationStudioConversationCallCause, automationStudioConversationCommandProgress } from "./progress.ts";

const TITLE = "Improve a Flow that already has steps";
const INSTRUCTION_TITLE_OPENING = 70;

export const AUTOMATION_STUDIO_CONVERSATION_IMPROVE: AutomationStudioConversationCommand = {
  background: true,
  startsRun: true,
  capability: {
    id: "flow.improve",
    title: TITLE,
    summary: "Saves what an existing Flow should do differently as an instruction on it, then runs the Flow, repairing its steps where they no longer do what it is told, and comes back with the result.",
    group: "Flows",
    control: "Improve automation",
    arguments: [
      { name: "flowId", describe: "The Flow it is about.", required: true },
      { name: "change", describe: "What the Flow should do differently. Core saves the person's own message as written in its place; this is used only when no message from the person started the request.", required: true }
    ],
    phrases: ["improve the flow", "change what it does", "make it also handle", "it should also", "fix it so that", "teach it to"],
    consequences: ["modify_existing"],
    reauthorizes: false
  },
  announce: ({ flowName }) => `I'll save the change on ${flowName ? `"${flowName}"` : "the Flow"}, then run it with that change and show you the result here.`,
  async run(context, args) {
    const progress = automationStudioConversationCommandProgress(TITLE);
    const flowId = automationStudioConversationCommandText(args, "flowId");
    if (!flowId) return progress.failed("I could not tell which Flow it is about");
    const said = await automationStudioConversationCommandInstruction(context, AUTOMATION_STUDIO_CONVERSATION_IMPROVE.capability, args, "change");
    if (said?.from === "argument") return progress.failed("Write explicit instructions before building the automation");
    if (!said) return progress.failed("I was not told what should change");
    progress.carry({ flowId });

    const saved = await context.port.call("save-flow-instruction", { projectId: context.projectId, flowId, ...automationStudioImprovementInstruction(said.text) });
    if (!saved.ok) return progress.failed(automationStudioConversationCallCause("saving what should change", saved));
    progress.carry({ instructionFrom: said.from });
    progress.landed(said.from === "person" ? "saved what should change as an instruction on the Flow" : `saved what should change as an instruction on the Flow, ${AUTOMATION_STUDIO_CONVERSATION_ARGUMENT_WORDS}`);

    return await automationStudioConversationFluxNodeWork(context, progress, automationStudioConversationFlowTask(context, flowId));
  }
};

/** What a person said should change, as the instruction Core stores: required, read while the Flow runs, titled by its opening words. */
function automationStudioImprovementInstruction(text: string): { title: string; body: string; requirement: "required"; tags: ["runtime"] } {
  const firstLine = text.split(/\r?\n/u)[0] ?? text;
  const sentence = (firstLine.split(/(?<=[.!?])\s/u)[0] ?? firstLine).trim();
  const opening = sentence.length > INSTRUCTION_TITLE_OPENING ? `${sentence.slice(0, INSTRUCTION_TITLE_OPENING - 3).trimEnd()}...` : sentence;
  return { title: `Improvement: ${opening}`, body: text, requirement: "required", tags: ["runtime"] };
}
