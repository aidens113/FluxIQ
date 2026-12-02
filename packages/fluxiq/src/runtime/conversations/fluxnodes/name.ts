// The FluxNode a chat task is (t1114 D2): `chat.` and the 40 hex of the task's own key, the same words on the
// same site (`answer-first/task-key/`). The words key is Core's existing one, so no new reading of the web
// address is added here: the same words on the same origin name the same FluxNode on every message, and the run,
// keyed by its words (`context.taskIdentity: "words"`), finds the Flow the chat saved for them and replays it.
//
// A task remembered by its key alone (`task.<hex>`) names its FluxNode without its words, and a task a FluxNode
// drove under its own key (`fluxnode:<name>:<hash>...`) is that FluxNode.

import { automationStudioAnswerFirstTaskKey } from "../../../framework/automation-service/service/answer-first/task-key/index.ts";

const TASK = /^task\.([0-9a-f]{40})$/u;
const CALLER = /^fluxnode:([a-z0-9][a-z0-9._-]*):[0-9a-f]{64}(?::|$)/u;

export const automationStudioConversationFluxNodeName = Object.freeze({
  /** The FluxNode the words name on the site `startLocation` is on. */
  ofWords(words: string, startLocation: string): string {
    return `chat.${automationStudioConversationFluxNodeName.ofTask(automationStudioAnswerFirstTaskKey({ instructionText: words, startLocation }))!.slice("chat.".length)}`;
  },
  /** The FluxNode a remembered task is, by its key; for a task a FluxNode drove, by that FluxNode's own key (`callerKey`). Undefined for neither. */
  ofTask(taskId: string, callerKey?: string | undefined): string | undefined {
    const driven = callerKey === undefined ? undefined : CALLER.exec(callerKey)?.[1];
    if (driven !== undefined) return driven;
    const hex = TASK.exec(taskId)?.[1];
    return hex === undefined ? undefined : `chat.${hex}`;
  }
});
