// How a closing service ends the task attempts it is running (t1125; `../../../service.ts` `close()`).
//
// **It stops them, and waits only for what is sure to finish.** Waiting for an attempt to end on its own could take
// a whole task, and waiting for the target to answer a call in flight cannot be promised at all: a client that went
// away never answers. So the service's closing signal is aborted, and each attempt stops where it stands
// (`./closing-cancellation.ts`): a model call or a wait is let go, and a call in flight at the target is no longer
// waited for (`./until-closing.ts`). The act gate then settles that call as one that may have landed, since nothing
// can say whether it did, and writes it (`runtime/answer-first/act-record/gate/act-gate.ts`, "when it throws"). A
// lasting act was already on the record as may have landed before it was sent, so the record never says less than
// that. The attempt then keeps its row as it stands and leaves it unended (`../attempt/run-attempt.ts`), so the next
// Core reads it as cut off and it can be carried on (`../interrupted/`): a restart is not a new way for a task to end.
//
// What is waited for is each build's own work to that point (`./track.ts`): writes to the act record, the task's
// memory and the row, then what the build keeps after its attempt answers, which end whether or not the target ever
// answers. Only then is the service `closed`, after which no write of its attempts may land
// (`../run-acts/act-writes.ts`): the next Core reads exactly what this one left.

import { AutomationStudioTaskAttemptClosed } from "./closed-error.ts";
import { automationStudioServiceTaskAttemptsOf } from "./service-attempts.ts";

/** Stops every attempt the service is running and waits for each to stop (header). Called again, it waits for the same. */
export async function closeAutomationStudioTaskAttempts(owner: object): Promise<void> {
  const held = automationStudioServiceTaskAttemptsOf(owner);
  if (!held.closing.signal.aborted) held.closing.abort(new AutomationStudioTaskAttemptClosed());
  await Promise.all([...held.running]);
  held.closed = true;
}
