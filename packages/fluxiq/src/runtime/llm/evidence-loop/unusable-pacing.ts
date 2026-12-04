// Decisions that cannot be used, one after another, are asked for again at a pace
// (t1131): the first at once, so the model is told what was wrong and fixes it, and
// each one after that from the one schedule of waits, until a decision can be used.
//
// One that was a decision, paid for and refused is answered at once every time: it is no
// failing service, and what it spends ends it. A wait there only slowed a build (t1131).
//
// Loop detection still decides what a repeat means and what the round does about
// it; this only says how soon the model is asked again. A model that answers
// garbage for ever and bills nothing was otherwise asked as fast as it answered.
//
// The run in a row is the run's, not the round's (`../../models/retry/pacing.ts`):
// a fresh round does not start the waits over. One that ends its round is counted
// with the rest, and its wait is owed to whatever asks next (`asks.ts` there).

import { AutomationStudioLlmModelPacing, automationStudioLlmModelWaitMs } from "../../models/retry/index.ts";
import type { AutomationStudioLlmUsageSummary } from "../../models/contracts/index.ts";
import { automationStudioLlmModelServiceWaitSaid } from "../model-wait/index.ts";
import { AUTOMATION_STUDIO_LLM_EVIDENCE_DECISION_SHAPE_INVALID_CODE } from "./decision-refusal.ts";

/** What a reply that was no decision of any kind is refused as, by the loop and by the harness. Such a model is failing, and is paced whatever it bills. */
const NO_DECISION_CODES: ReadonlySet<string> = new Set([AUTOMATION_STUDIO_LLM_EVIDENCE_DECISION_SHAPE_INVALID_CODE, "llm_output.invalid_evidence_decision", "llm_output.kind_mismatch"]);

export function automationStudioLlmEvidenceUnusablePacing(wait: (milliseconds: number, signal?: AbortSignal) => Promise<void>, signal: AbortSignal | undefined): {
  /** One more decision that could not be used: waits before it is asked for again. */
  unusable(): Promise<void>;
  /** One more, and the round ends on it: what asks next waits first. */
  endedUnusable(): void;
  /** Whether a decision that could be read was paid for, whatever Core answered it: the model is told at once, and what it spends is what ends it. `issueCodes` is why it was refused, where it was. */
  paid(usage: AutomationStudioLlmUsageSummary | undefined, issueCodes?: readonly string[]): boolean;
  /** A decision that can be used: the next unusable one is asked again at once. */
  usable(): void;
} {
  const pacing = AutomationStudioLlmModelPacing.current() ?? new AutomationStudioLlmModelPacing();
  return {
    async unusable() {
      pacing.unusableInARow += 1;
      if (pacing.unusableInARow === 1) return;
      const waitMs = automationStudioLlmModelWaitMs(pacing.unusableInARow - 2);
      await automationStudioLlmModelServiceWaitSaid({ waitMs, why: "unusable" }, async () => await wait(waitMs, signal));
    },
    endedUnusable() {
      pacing.unusableInARow += 1;
      pacing.asks.unusable(pacing.unusableInARow);
    },
    paid(usage, issueCodes = []) {
      return (usage?.estimatedCostUsd ?? 0) > 0 && !issueCodes.some((code) => NO_DECISION_CODES.has(code));
    },
    usable() {
      pacing.answered();
    }
  };
}
