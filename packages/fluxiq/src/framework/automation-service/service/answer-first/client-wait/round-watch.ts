// One round, watched for the client it acts through going away. A call that comes back with no client connected, whatever
// it answered, ends the round there: shown to a model, "no client" is an error it can only meet again, call after call.
// What a call the client took with it may have done is the act record's to say, as it always was.
//
// **A call is made, never refused here, with no client connected** (t1142). Whether a client is there is the call's own to
// meet, as every target it acts on is: the environment refuses it before anything is sent, as not ready yet, and waits
// for a client under Core's one retry rule, woken as one comes back and shows where it stands
// (`framework/environments/evidence/run-node/retries/`). A client whose connection dropped and that came back by itself
// is then the same client, and the run goes on with no person asked; one that is still gone when the call comes back
// ends the round, and the attempt waits for a person to connect one. Refused here before the call, a drop between two
// acts made the run wait for a person even for a client already on its way back. Nothing is sent with none connected,
// so nothing reaches the act record as one that may have landed.
//
// Nothing here waits for a client to come back and nothing times it: a command in flight is already waited for as long as
// the client gateway waits for the client it was sent to, reconnected or not, and a call not yet sent as long as Core's
// retry rule waits for any target, before its call comes back here.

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
  /** `execute`, ending the round when its call comes back to no client connected (the header). */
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
      try {
        return await execute(call);
      } finally {
        // Aborted rather than thrown: the call's own answer, or its own throw, is recorded as it is, and the loop ends at its next turn.
        if (automationStudioAnswerFirstClientMissing(run)) gone.abort();
      }
    }) as Execute
  };
}
