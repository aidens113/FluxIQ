import { automationStudioFlowDraftStepIsProposed, type AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import type { AutomationStudioAnswerFirstFlowRunOutcome } from "../flow-run/index.ts";
import type { AutomationStudioAnswerFirstAttemptPrior } from "./prior.ts";

const CUT_OFF = "The task was cut off before this step ran.";
const CUT_OFF_SOMEWHERE = "The task was cut off while its saved Flow ran, and nothing says how far it got.";

/**
 * Where a carried-on attempt's saved Flow had got to when it was cut off, as its stop: the first of its steps after one that
 * ran that did not run itself. The Flow never runs again, so what is done from there by hand stands in for the steps it
 * left (`../flow-run/stand-in.ts`), as it does in the attempt whose run stopped there. Nothing where the run's record says
 * none of its steps ran, or all did.
 *
 * **Cut off with nothing said of how far it got** (`progressUnknown`, t1142). Which saved steps ran is written when an
 * attempt ends, and an attempt cut off by Core closing or dying under it never ended: the task remembers none of its
 * steps, or none of them says it ran or not. Its stop is then its first saved step, said as not known, and what was done
 * by hand from there stands in for the saved steps it did again, from the end of the Flow back (`../flow-run/stand-in.ts`).
 */
export function automationStudioAnswerFirstLeftAt(prior: Pick<AutomationStudioAnswerFirstAttemptPrior, "path" | "origins"> | undefined, startedWith: readonly AutomationStudioFlowDraftStep[]): { outcome: AutomationStudioAnswerFirstFlowRunOutcome; wentOut: true; progressUnknown?: true } | undefined {
  if (!prior || prior.path === "explore") return undefined;
  const saved = new Set(startedWith.filter(automationStudioFlowDraftStepIsProposed).map((step) => step.position));
  const origins = prior.origins.filter((origin) => origin.from === "saved" && saved.has(origin.position)).sort((a, b) => a.position - b.position);
  if (origins.every((origin) => origin.ran === undefined)) {
    const first = startedWith.filter(automationStudioFlowDraftStepIsProposed).sort((a, b) => a.position - b.position)[0];
    return first ? { wentOut: true, progressUnknown: true, outcome: { kind: "ran", reachedEnd: false, steps: [], failing: { position: first.position, happened: CUT_OFF_SOMEWHERE } } } : undefined;
  }
  const ran = origins.map((origin) => origin.ran === "passed" || origin.ran === "skipped");
  const at = ran.indexOf(false);
  const left = origins[at];
  if (at < 1 || !left) return undefined;
  return { wentOut: true, outcome: { kind: "ran", reachedEnd: false, steps: [], failing: { position: left.position, happened: CUT_OFF } } };
}
