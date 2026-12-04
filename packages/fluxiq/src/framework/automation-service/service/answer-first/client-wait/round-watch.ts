// One round, watched for the client it acts through going away. A call that comes back with no client connected, whatever
// it answered, ends the round there: shown to a model, "no client" is an error it can only meet again, call after call.
// A call is not sent at all with none connected, so it reaches no act record as one that may have landed. What a call the
// client took with it may have done is the act record's to say, as it always was.
//
// Nothing here waits for a client to come back and nothing times it: a command in flight is already waited for as long as
// the client gateway waits for the client it was sent to, reconnected or not, before its call comes back here.

import type { AutomationStudioLlmEvidenceLoopInput } from "../../../../../runtime/llm/index.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "../attempt/index.ts";
import { AutomationStudioAnswerFirstClientLeft } from "./client-left.ts";
import { automationStudioAnswerFirstClientMissing } from "./waits.ts";

type Execute = AutomationStudioLlmEvidenceLoopInput["executeTool"];

export type AutomationStudioAnswerFirstClientWatch = {
  /** Aborted once the client has gone: the round runs under it. */
  signal: AbortSignal;
  /** Ends the round where no client is connected, before anything is asked of a model. */
  checkpoint(): void;
  /** `execute`, not sent with no client connected and ending the round when its call comes back to none. */
  executeTool(execute: Execute): Execute;
};

export function automationStudioAnswerFirstClientWatch(run: Pick<AutomationStudioAnswerFirstAttemptRun, "clients">): AutomationStudioAnswerFirstClientWatch {
  const gone = new AbortController();
  const checkpoint = (): void => {
    if (!automationStudioAnswerFirstClientMissing(run)) return;
    gone.abort();
    throw new AutomationStudioAnswerFirstClientLeft();
  };
  return {
    signal: gone.signal,
    checkpoint,
    executeTool: (execute) => (async (call) => {
      checkpoint();
      try {
        return await execute(call);
      } finally {
        // Aborted rather than thrown: the call's own answer, or its own throw, is recorded as it is, and the loop ends at its next turn.
        if (automationStudioAnswerFirstClientMissing(run)) gone.abort();
      }
    }) as Execute
  };
}
