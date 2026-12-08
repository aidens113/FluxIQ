// A permission question's handlers, told once it is open (I4).
//
// Notify only. The question is raised exactly when it always was, opened to the person first, and
// answered by a person in FluxIQ through an authenticated channel; its raiser's wait is neither
// changed nor delayed, so a caller that waits two minutes still waits two minutes and one that does
// not wait still does not. Each handler in order may relay it -- post it to a channel, page someone
// -- and never answer it: its method is `relay`, whose outcome cannot be `resolved`, and one that
// arrives anyway is declined `refused_by_guard`. Nothing here builds an answer.
//
// The chain ends at the first `declined: relayed` (someone was told, and answers in FluxIQ) or when
// the person's wait ends; every other decline moves on to the next handler. One record is written
// once both the chain and the raiser's wait, if it waits, are done.

import type { Need } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioAskAnswer } from "../../parking/index.ts";
import type { AutomationStudioPermissionNeed } from "../types.ts";
import { automationStudioNeedLogWrite } from "./need/index.ts";
import { automationStudioNeedSettled } from "./race.ts";
import { automationStudioNeedHandlerTurn } from "./turn.ts";
import type { AutomationStudioNeedChainEntry, AutomationStudioNeedHandlerTrace, AutomationStudioNeedLog, AutomationStudioNeedPersonEnd, AutomationStudioNeedStatus } from "./types.ts";

/** A permission question being relayed: what its raiser's wait goes through, and when the relay is done. */
export type AutomationStudioNeedRelay = {
  /** Runs the raiser's own wait unchanged, ends the relay with it, and records the need. */
  awaited(wait: () => Promise<AutomationStudioAskAnswer | undefined>, signal: AbortSignal | undefined): Promise<AutomationStudioAskAnswer | undefined>;
  /** Settles a moment after every turn has ended, once a raiser that waits has begun to. */
  done: Promise<void>;
};

export function automationStudioNeedRelay(input: { need: Need; entries: readonly AutomationStudioNeedChainEntry[]; now: () => number; log: AutomationStudioNeedLog }): AutomationStudioNeedRelay {
  const need = input.need as AutomationStudioPermissionNeed;
  const traces: AutomationStudioNeedHandlerTrace[] = [];
  let personEnded: (how: AutomationStudioNeedPersonEnd) => void = () => undefined;
  const personEnd = new Promise<AutomationStudioNeedPersonEnd>((resolve) => {
    personEnded = resolve;
  });
  let ended = false;
  void personEnd.then(() => {
    ended = true;
  });
  let waiting = false;
  let logged = false;
  const write = (resolvedBy: string | null, status: AutomationStudioNeedStatus): void => {
    if (logged) return;
    logged = true;
    automationStudioNeedLogWrite(input.log, { needKind: need.kind, needId: need.needId, handlers: traces, resolvedBy, status });
  };

  const chain = (async (): Promise<void> => {
    for (const entry of input.entries) {
      if (ended) break;
      const handler = entry.handler;
      const relay = handler?.relay;
      const turn = await automationStudioNeedHandlerTurn({
        entry,
        need,
        call: handler && relay ? (context) => relay.call(handler, need, context) : undefined,
        now: input.now,
        person: personEnd,
        refuseResolved: true
      });
      traces.push(turn.trace);
      if (turn.endedBy !== "handler" || turn.trace.reason === "relayed") break;
    }
  })();
  // A raiser that waits begins to in the same task its question was opened in, so one that has not
  // by the next task never will, and the record is the relay's own.
  const done = chain.then(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  void done.then(() => {
    if (!waiting) write(null, "not_waited");
  });

  return {
    done,
    async awaited(wait, signal) {
      waiting = true;
      const settled = await automationStudioNeedSettled(wait);
      const answer = settled.ok ? settled.value : undefined;
      personEnded(signal?.aborted ? "cancelled" : answer ? "answered_elsewhere" : "deadline");
      await chain;
      write(answer ? "person" : null, answer ? "answered" : signal?.aborted ? "cancelled" : settled.ok ? "expired" : "unreachable");
      if (!settled.ok) throw settled.error;
      return answer;
    }
  };
}
