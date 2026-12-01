// The FluxNode a Flow's goal names when the Flow says no FluxNode of its own (t1114 B13 follow-up): `chat.` and the 40 hex
// of the task's own key (its words on its start's site, `../../answer-first/task-key/`), the name the chat gives the same
// words (`runtime/conversations/fluxnodes/name.ts`), so whichever client runs the Flow first, every later run names one
// FluxNode. The task key is reached by a dynamic import, as the pins reach it (`../pin/`).

const TASK = /^task\.([0-9a-f]{40})$/u;

export async function fluxNodeChatName(words: string, startLocation: string): Promise<string | undefined> {
  const { automationStudioAnswerFirstTaskKey } = await import("../../answer-first/task-key/index.ts");
  const hex = TASK.exec(automationStudioAnswerFirstTaskKey({ instructionText: words, startLocation }))?.[1];
  return hex === undefined ? undefined : `chat.${hex}`;
}
