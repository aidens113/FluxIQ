// A person-only check offered to its handlers while the person is asked (I4).
//
// 1. The person's wait starts at once, on the inner port, with the raiser's own wait unchanged
//    (its expiry, its `standing`) and the run's cancellation passed through. The question was
//    already opened to the person, so the person's answer wins at any moment: it ends the turn of
//    whichever handler has it, and no later handler is offered the need.
// 2. Each handler takes its turn in order (`./turn.ts`).
//    - `resolved` becomes the check's Continue as `handler:<id>` (`./handler-answer.ts`), settled
//      in the same store a person answers in (`settle`), which takes one answer per ask: if the
//      person's landed first, theirs stands. The person's wait then returns whichever answer won,
//      exactly as it returns a person's.
//    - `declined: relayed` says a person elsewhere was told and will answer in FluxIQ, so the
//      chain moves on to the person. Every other decline, a throw, a lost reply or a hand-off past
//      its time moves on to the next handler.
// 3. The person is always last: the person's wait goes on as it always has.
//
// No new ending: every outcome is the person's wait's own, and the worst case is that wait exactly
// as it was without handlers.

import type { Need } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioAsk } from "../../interaction/index.ts";
import type { AutomationStudioAskAnswer, AutomationStudioParkingPort } from "../../parking/index.ts";
import type { AutomationStudioSolvableNeed } from "../types.ts";
import { AUTOMATION_STUDIO_NEED_HANDLER_ACTOR_PREFIX, automationStudioNeedHandlerAnswer } from "./handler-answer.ts";
import { automationStudioNeedLogWrite } from "./need/index.ts";
import { automationStudioNeedSettled } from "./race.ts";
import { automationStudioNeedHandlerTurn } from "./turn.ts";
import type { AutomationStudioNeedChainEntry, AutomationStudioNeedHandlerTrace, AutomationStudioNeedLog, AutomationStudioNeedPersonEnd } from "./types.ts";

type Wait = Parameters<NonNullable<AutomationStudioParkingPort["awaitAnswer"]>>[1];

export async function automationStudioNeedSolve(input: {
  awaitInner: NonNullable<AutomationStudioParkingPort["awaitAnswer"]>;
  ask: AutomationStudioAsk;
  wait: Wait;
  need: Need;
  entries: readonly AutomationStudioNeedChainEntry[];
  /** Records a handler's answer where the person answers; absent, the answer is the run's at once. */
  settle: ((ask: AutomationStudioAsk, answer: AutomationStudioAskAnswer) => Promise<void>) | undefined;
  now: () => number;
  log: AutomationStudioNeedLog;
}): Promise<AutomationStudioAskAnswer | undefined> {
  const { ask, wait, now } = input;
  const need = input.need as AutomationStudioSolvableNeed;
  // The person's wait gets a signal of its own, following the run's, so a handler's answer with no
  // store to settle it in can end the wait too.
  const personControl = new AbortController();
  const follow = (): void => personControl.abort();
  if (wait.signal?.aborted) follow();
  else wait.signal?.addEventListener("abort", follow, { once: true });
  const personWait: Wait = { ...wait, signal: personControl.signal };
  const person = automationStudioNeedSettled(() => input.awaitInner(ask, personWait));
  let personEnded = false;
  const personEnd: Promise<AutomationStudioNeedPersonEnd> = person.then((settled) => {
    personEnded = true;
    if (wait.signal?.aborted) return "cancelled";
    return settled.ok && settled.value ? "answered_elsewhere" : "deadline";
  });
  const traces: AutomationStudioNeedHandlerTrace[] = [];
  let unsettled: AutomationStudioAskAnswer | undefined;
  try {
    for (const entry of input.entries) {
      if (personEnded || wait.signal?.aborted) break;
      const handler = entry.handler;
      const handle = handler?.handle;
      const turn = await automationStudioNeedHandlerTurn({
        entry,
        need,
        call: handler && handle ? (context) => handle.call(handler, need, context) : undefined,
        now,
        person: personEnd,
        signal: wait.signal,
        refuseResolved: false
      });
      traces.push(turn.trace);
      if (turn.endedBy !== "handler") break;
      if (turn.trace.outcome === "resolved") {
        const answer = automationStudioNeedHandlerAnswer(ask, entry.id, now());
        if (input.settle) {
          try {
            await input.settle(ask, answer);
          } catch {
            /* best-effort: the store took another answer first (the person's) or could not take this one; the person's wait says what the ask now holds */
          }
        } else {
          unsettled = answer;
          personControl.abort();
        }
        break;
      }
      if (turn.trace.reason === "relayed") break;
    }
    const settled = await person;
    // With no store, a person's answer that beat the handler's still stands, and a wait that
    // failed only because the handler's answer ended it does not fail the run.
    const answer = settled.ok ? (settled.value ?? unsettled) : unsettled;
    const failed = !settled.ok && answer === undefined;
    automationStudioNeedLogWrite(input.log, {
      needKind: need.kind,
      needId: need.needId,
      handlers: traces,
      resolvedBy: answer ? resolvedBy(answer) : null,
      status: answer ? "answered" : wait.signal?.aborted ? "cancelled" : failed ? "unreachable" : "expired"
    });
    if (!settled.ok && answer === undefined) throw settled.error;
    return answer;
  } finally {
    wait.signal?.removeEventListener("abort", follow);
  }
}

function resolvedBy(answer: AutomationStudioAskAnswer): string {
  return answer.actorId?.startsWith(AUTOMATION_STUDIO_NEED_HANDLER_ACTOR_PREFIX) ? answer.actorId : "person";
}
