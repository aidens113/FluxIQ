import type { AutomationStudioNodeAttemptTrace } from "./contracts.ts";
import { AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS, type AutomationStudioStepProgress } from "./progress/index.ts";
import type { AutomationStudioStepLoopContext } from "./step-loop/index.ts";

/**
 * The steps the run may take after one attempt. An explicit `maxSteps` is the
 * caller's own figure and stands. Without one, only getting somewhere gives a
 * run steps (`./progress/`): what it has left begins again, as many as a run may
 * take without progress, or as many as its loop's author allows one pass when
 * that is more. A pass, a reset list or a repeated visit gives none of itself,
 * so no cycle of them mints steps (t1131 finding 3). A retry is not a step
 * without progress: how often one arrival at a node may try it is its own
 * policy's (`./retry-policy.ts`), and is never cut short here.
 */
export function automationStudioStepsAllowed(ctx: Pick<AutomationStudioStepLoopContext, "maxSteps" | "options" | "step">, attempt: Pick<AutomationStudioNodeAttemptTrace, "status" | "retry">, progress: AutomationStudioStepProgress): number {
  if (ctx.options.maxSteps !== undefined) return ctx.maxSteps;
  const allowed = attempt.retry ? ctx.maxSteps + 1 : ctx.maxSteps;
  if (attempt.status !== "succeeded" || !progress.moved) return allowed;
  return Math.max(allowed, ctx.step + 1 + Math.max(AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS, progress.stepsForPass));
}
