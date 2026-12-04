/**
 * The most steps a Repeat's author may give one pass (`maxStepsPerIteration`):
 * forty times what a run may take without progress
 * (`engine/automation/progress/max-steps-without-progress.ts`). A safety bound on
 * the number itself, not a limit on the work: a pass that gets somewhere has its
 * steps from that, whatever its length, so the number only says how long one
 * pass may go on with nothing new to show. A document is anybody's to write, so
 * a Flow giving more is refused where it is saved, imported or compiled
 * (`flows/executable/validation/steps-per-pass.ts`), and a stored one is held to
 * it where it is read (`engine/automation/progress/frame-progress.ts`).
 */
export const AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS = 10_000;
