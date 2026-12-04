import { automationStudioFlowDraftStepIsProposed, type AutomationStudioFlowDraftStep } from "../../../../../runtime/flow-authoring/draft/index.ts";
import type { AutomationStudioAnswerFirstFlowRunOutcome } from "../flow-run/index.ts";
import type { AutomationStudioAnswerFirstAttemptPrior } from "./prior.ts";

/**
 * Where a carried-on attempt's saved Flow had got to when it was cut off, as its stop: the first of its steps after one that
 * ran that did not run itself. The Flow never runs again, so what is done from there by hand stands in for that step
 * (`../flow-run/stand-in.ts`), as it does in the attempt whose run stopped there. Nothing where no step of it ran, or all did.
 */
export function automationStudioAnswerFirstLeftAt(prior: Pick<AutomationStudioAnswerFirstAttemptPrior, "path" | "origins"> | undefined, startedWith: readonly AutomationStudioFlowDraftStep[]): { outcome: AutomationStudioAnswerFirstFlowRunOutcome; wentOut: true } | undefined {
  if (!prior || prior.path === "explore") return undefined;
  const saved = new Set(startedWith.filter(automationStudioFlowDraftStepIsProposed).map((step) => step.position));
  const origins = prior.origins.filter((origin) => origin.from === "saved" && saved.has(origin.position)).sort((a, b) => a.position - b.position);
  const ran = origins.map((origin) => origin.ran === "passed" || origin.ran === "skipped");
  const at = ran.indexOf(false);
  const left = origins[at];
  if (at < 1 || !left) return undefined;
  return { wentOut: true, outcome: { kind: "ran", reachedEnd: false, steps: [], failing: { position: left.position, happened: "The task was cut off before this step ran." } } };
}
