// The before reading each attempt took, held for a later attempt that carries its acts
// (lane B, unsure-loop D2). A later attempt's acts are carried as "Already done earlier", and its
// own before side can only be read after them, so without this its judge had no reading from
// before them and asked for one no look could ever give.
//
// **In memory only, on purpose.** A reading is a page view, and it holds page text. What is
// persisted beside a Flow (the act record, the task's memory) holds none, because it carries
// across tasks (`runtime/answer-first/act-record/item-names.ts`). So nothing here is written
// where another process can read it: a Core that restarted holds none, and the judge is then told
// the reading was the earlier attempt's and is not held (`./witnesses.ts`), never shown one made up.
//
// **Owned by its attempt while it goes on, and by the attempt's task after** (t1131 finding 10): once the attempt's work
// here is over the reading leaves memory, sealed, and is read back by the task's next attempt, until the task no longer
// names the attempt (`../held-evidence/`).
//
// Keyed by the attempt that holds the reading. A later attempt carrying it keeps the same
// reading under its own id, so a third attempt, which carries the second's record, finds it too.

import type { JsonObject } from "../../../../../core/index.ts";
import { AutomationStudioJudgeWitnessPages } from "../../../../../runtime/result-verification/judge-evidence/index.ts";
import { AutomationStudioAnswerFirstHeldEvidence } from "../held-evidence/index.ts";

export type AutomationStudioAnswerFirstBeforeReadings = {
  /** Holds the reading from before every act `attemptId`'s judge sees. */
  keep(attemptId: string, before: JsonObject): void;
  /** The reading `attemptId` holds, or none. */
  get(attemptId: string): JsonObject | undefined;
};

const HELD = new WeakMap<object, AutomationStudioAnswerFirstBeforeReadings>();

/** The service's before readings, made on first ask. */
export function automationStudioAnswerFirstBeforeReadingsOf(owner: object): AutomationStudioAnswerFirstBeforeReadings {
  const known = HELD.get(owner);
  if (known) return known;
  const readings = AutomationStudioAnswerFirstHeldEvidence.of(owner).shelf<JsonObject>("before", {
    // A carried-on attempt's is its journal's finding, with the page kept beside it.
    written: (before) => JSON.stringify({ before, page: AutomationStudioJudgeWitnessPages.of(before) }),
    read: (text) => {
      const { before, page } = JSON.parse(text) as { before: JsonObject; page?: JsonObject };
      if (page !== undefined) AutomationStudioJudgeWitnessPages.hold({ page }, before);
      return before;
    }
  });
  const made: AutomationStudioAnswerFirstBeforeReadings = {
    keep: (attemptId, before) => readings.hold(attemptId, before),
    get: (attemptId) => readings.get(attemptId)
  };
  HELD.set(owner, made);
  return made;
}
