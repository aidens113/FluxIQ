/**
 * How many steps a run takes between the turns it gives the process
 * (`turn.ts`). A step that asks a host anything already waits on the answer, so
 * this is felt only by a run of steps that are all the engine's own, and there
 * it sets how long anything else waits: a few dozen steps, a handful of
 * milliseconds. Timing only: no step is refused, shortened or ended by it.
 */
export const AUTOMATION_STUDIO_STEPS_BETWEEN_TURNS = 32;
