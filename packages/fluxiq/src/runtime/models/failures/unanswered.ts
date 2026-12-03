// A model provider that is not answering: counted on its own, and asked again,
// with a widening wait, until it answers.
//
// **The failure this closes (live run `run-muq05kas-058193f0`, 2026-10-01,
// during a DeepSeek outage).** Every decision call waited out its 45-second
// deadline and came back `llm.provider_timeout`. The loop read each one as an
// unusable decision: it told the model its decision could not be used --
// a decision the model never made -- and asked again, eight times, six
// minutes in all. Then the round counted as stalled, the build "explored
// again", and a second round began waiting in turn, while the person's chat
// said "Thinking about the next step" the whole time.
//
// Nothing arrived, so nothing was wrong with the model's work and nothing is
// said to the model. A timeout, an unreachable network, a server error and a
// rate limit are the provider not answering; one of them followed by an answer
// is a moment, and the loop asks again.
//
// **No count of them ends the loop (t1131).** Three in a row used to end it
// `llm_evidence_loop.provider_unavailable`, and the round with it. A provider
// that is not answering is a recoverable failure, and "a build never gives up on
// a recoverable failure" (user, 2026-10-07): the loop asks again until the
// provider answers or the person stops it, waiting between asks
// (`unansweredWaitMs`). Every one of them waits the one schedule's own wait
// first (`../retry/schedule.ts`), so an outage is never a tight loop: a timeout
// too, since only the adapter knows whether it really waited out its deadline. A
// provider that answers with a refusal (a rejected key, an empty balance) is not
// one of these and ends the loop as before (`./failure-disposition.ts`).

import { automationStudioLlmModelWaitMs } from "../retry/schedule.ts";

/**
 * The provider codes for a call that got no answer. A reply that arrived and
 * could not be read is not one (`./unreadable-reply.ts`). `llm.provider_http_error`
 * reaches the loop only as a server error: any other status ends the loop
 * before it is asked again (`./failure-disposition.ts`).
 */
const UNANSWERED_CODES: ReadonlySet<string> = new Set([
  "llm.provider_timeout",
  "llm.provider_network_error",
  "llm.provider_http_error",
  "llm.provider_rate_limited",
  // A throw nobody named: nothing arrived, and nothing says it will not next time.
  "llm.provider_request_failed"
]);

/** What each code means for the person, as a clause. */
const CODE_SAID: Readonly<Record<string, string>> = Object.freeze({
  "llm.provider_timeout": "it did not answer before the time allowed for each request ran out",
  "llm.provider_network_error": "it could not be reached",
  "llm.provider_http_error": "it answered with a server error",
  "llm.provider_rate_limited": "it turned the requests away as too many",
  "llm.provider_request_failed": "the request to it failed"
});

/** Whether a failed decision call's codes say the provider gave no answer. */
export function automationStudioLlmProviderUnanswered(issueCodes: readonly string[]): boolean {
  return issueCodes.length > 0 && issueCodes.every((code) => UNANSWERED_CODES.has(code));
}

/** How a loop the provider stopped answering ended. */
export type AutomationStudioLlmEvidenceLoopProviderUnavailable = {
  /** The unbroken run of unanswered calls the loop is in. */
  inARow: number;
  /** The codes of that run, commonest first. */
  codes: string[];
  /** The commonest, said in words, for the build's ending to quote. */
  said: string;
  /**
   * Whether any decision call of this loop got a reply, whatever it said
   * (t619): false when every call failed before anything arrived, which the
   * build's ending publishes as `providerResponse: "not_received"`.
   */
  replied: boolean;
};

/** The loop's run of unanswered decision calls. */
export type AutomationStudioLlmProviderUnansweredCount = {
  /** Something arrived, whatever it then said: the run is broken. */
  answered(): void;
  /** One more call with no answer: how long to wait before asking again (header). Never an ending. */
  unanswered(code: string): number;
  summary(): AutomationStudioLlmEvidenceLoopProviderUnavailable;
};

/** The wait before asking again after the `inARow`th unanswered call of a run (header). */
export function automationStudioLlmProviderUnansweredWaitMs(inARow: number): number {
  return automationStudioLlmModelWaitMs(inARow - 1);
}

export function automationStudioLlmProviderUnansweredCount(): AutomationStudioLlmProviderUnansweredCount {
  let run: string[] = [];
  let replied = false;
  return {
    answered() {
      run = [];
      replied = true;
    },
    unanswered(code) {
      run.push(code);
      return automationStudioLlmProviderUnansweredWaitMs(run.length);
    },
    summary() {
      const counts = new Map<string, number>();
      for (const code of run) counts.set(code, (counts.get(code) ?? 0) + 1);
      const codes = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([code]) => code);
      return { inARow: run.length, codes, said: CODE_SAID[codes[0] ?? ""] ?? "it did not answer", replied };
    }
  };
}
