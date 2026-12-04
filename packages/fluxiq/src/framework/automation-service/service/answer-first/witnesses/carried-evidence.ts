// The trail entries each attempt's acts landed with (`./act-evidence.ts`), held for a later attempt that carries those
// acts (t1075 D), as the before reading is (`./before-readings.ts`).
//
// **In memory only, on purpose.** A trail entry holds what the site answered, page text among it. What is persisted
// beside a Flow (the act record, the task's memory) holds none. So nothing here is written where another process can
// read it: a Core that restarted holds none, and a carried act is then shown to its judge by its words alone, as it was
// before. Owned as a before reading is (`./before-readings.ts`, t1131 finding 10): by its attempt while that goes on, and
// after that by the task whose memory names the attempt (`../held-evidence/`).
//
// Keyed by the attempt that holds the evidence. An attempt hands over, at the moment a later attempt opens, what it was
// handed and what its own acts landed with (`hold` takes it as a function for that reason), so a third attempt, which
// carries the second's record and through it the first's acts, finds the first's evidence too.

import type { AutomationStudioResultTrailStep } from "../../../../../runtime/result-verification/index.ts";
import { AutomationStudioAnswerFirstHeldEvidence } from "../held-evidence/index.ts";

/** The entries each act landed with, by the act's id. */
type Evidence = ReadonlyMap<string, readonly AutomationStudioResultTrailStep[]>;

export type AutomationStudioAnswerFirstCarriedEvidence = {
  /** How `attemptId`'s evidence is read when a later attempt asks: what it was handed, and what its own acts landed with by then. */
  hold(attemptId: string, evidence: () => Evidence): void;
  /** `attemptId`'s evidence as it stands now, or none where none is held. */
  get(attemptId: string): Evidence | undefined;
};

const HELD = new WeakMap<object, AutomationStudioAnswerFirstCarriedEvidence>();

/** The service's carried evidence, made on first ask. */
export function automationStudioAnswerFirstCarriedEvidenceOf(owner: object): AutomationStudioAnswerFirstCarriedEvidence {
  const known = HELD.get(owner);
  if (known) return known;
  const held = AutomationStudioAnswerFirstHeldEvidence.of(owner).shelf<() => Evidence>("act_evidence", {
    written: (evidence) => JSON.stringify([...evidence()]),
    read: (text) => {
      const evidence: Evidence = new Map(JSON.parse(text) as [string, AutomationStudioResultTrailStep[]][]);
      return () => evidence;
    }
  });
  const made: AutomationStudioAnswerFirstCarriedEvidence = {
    hold: (attemptId, evidence) => held.hold(attemptId, evidence),
    get: (attemptId) => held.get(attemptId)?.()
  };
  HELD.set(owner, made);
  return made;
}
