import type { AutomationStudioNodeAttemptTrace } from "./contracts.ts";
import { AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS, type AutomationStudioStepProgress } from "./progress/index.ts";
import type { AutomationStudioStepLoopContext } from "./step-loop/index.ts";

type Run = Pick<AutomationStudioStepLoopContext, "maxSteps" | "options" | "step">;

/**
 * The steps one frame of a run may take, kept from its first step to its last.
 * An explicit `maxSteps` is the caller's own figure and stands. Without one,
 * only getting somewhere gives a run steps (`./progress/`): what it has left
 * begins again, as many as a run may take without progress. A pass, a reset
 * list or a repeated visit gives none of itself, so no cycle of them mints
 * steps (t1131 finding 3).
 *
 * A Repeat's pass may hold steps of its own, as many as its author gave it
 * (`./progress/frame-progress.ts`). They are counted from the arrival that
 * begins the pass and stand beside the run's own only while that pass is under
 * way: when it ends, or the run leaves its loop, they go back, and what the run
 * may take is again what its progress gave it (t1131 N1). The steps a pass took
 * on its own are not held against what comes after it: the run's steps without
 * progress are counted from where the pass's went back.
 *
 * A retry is not a step without progress: how often one arrival at a node may
 * try it is its own policy's (`./retry-policy.ts`), and is never cut short
 * here.
 */
export class AutomationStudioIterationAllowance {
  /** The step each pass under way has its own steps up to, by which of the frame's passes given steps it is. */
  private readonly passes = new Map<number, number>();
  /** The step the run's steps without progress are counted after: the last that got somewhere, or the one a pass's own steps went back at. */
  private since: { step: number; nodeId: string } | undefined;
  /** The retries since then, which are none of the steps that got nowhere. */
  private retried = 0;

  /** `byProgress` is the step the run must have got somewhere by; `began`, the step this frame began at, or carried on from. */
  constructor(private byProgress: number, private readonly began: number) {}

  /** The steps the run may take, after one settled attempt of `nodeId`. */
  after(run: Run, nodeId: string, attempt: Pick<AutomationStudioNodeAttemptTrace, "status" | "retry">, progress: Pick<AutomationStudioStepProgress, "moved" | "passes">): number {
    if (run.options.maxSteps !== undefined) return run.maxSteps;
    if (attempt.retry) {
      this.byProgress += 1;
      this.retried += 1;
      for (const [pass, upTo] of this.passes) this.passes.set(pass, upTo + 1);
    }
    let wentBack = false;
    for (const pass of [...this.passes.keys()]) {
      if (progress.passes.has(pass)) continue;
      this.passes.delete(pass);
      wentBack = true;
    }
    for (const [pass, steps] of progress.passes) {
      if (!this.passes.has(pass)) this.passes.set(pass, run.step + 1 + steps);
    }
    if (wentBack || (attempt.status === "succeeded" && progress.moved)) {
      this.byProgress = Math.max(this.byProgress, run.step + 1 + AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS);
      this.since = { step: run.step, nodeId };
      this.retried = 0;
    }
    return Math.max(this.byProgress, ...this.passes.values());
  }

  /**
   * What a run parked at `step` carries of its steps. The run that carries on
   * begins its passes anew, so of a pass's own steps it carries no more than a
   * run may take without progress from where it parked.
   */
  carried(run: Run, step: number): number {
    if (run.options.maxSteps !== undefined) return run.maxSteps;
    return Math.min(run.maxSteps, Math.max(this.byProgress, step + 1 + AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS));
  }

  /**
   * Why the run ended at its steps, with `nodeId` next: the caller's own figure,
   * or how many steps in a row got nowhere and which step they came after. Its
   * words hold numbers and node ids only, so a reader may know them by their
   * shape.
   */
  ended(run: Run, nodeId: string): string {
    if (run.options.maxSteps !== undefined) return `Maximum step count exceeded: ${run.maxSteps}.`;
    const { since } = this;
    const taken = run.maxSteps - (since ? since.step + 1 : this.began) - this.retried;
    const which = since
      ? `the ones after node ${since.nodeId} (step ${since.step + 1} of the run)`
      : this.began > 0 ? `the ones from step ${this.began + 1} of the run, where it carried on` : "its first ones";
    return `The run made no progress for ${Math.max(0, taken)} steps in a row, ${which}, and stopped at node ${nodeId}. A step makes progress when it succeeds for the first time, reaches a list item not reached before, stores a row not stored before, or ends in a state its repeat has not been in.`;
  }
}
