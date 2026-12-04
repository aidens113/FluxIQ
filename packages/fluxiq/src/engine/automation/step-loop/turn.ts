import { AUTOMATION_STUDIO_STEPS_BETWEEN_TURNS } from "./steps-between-turns.ts";

// The process's own, taken when this module loads: a clock a test has put in
// its place is for what the run waits on, not for the turn it gives.
const oneTurn = setImmediate;

/**
 * The turn a run gives the process between steps. A step of the engine's own
 * (a route, a count, a stored row) settles without leaving the thread, so a run
 * made only of them would hold it from its first step to its last: no timer
 * would fire, no deadline would be seen, nothing would be read or answered and
 * no other run would move. So every so many steps
 * (`steps-between-turns.ts`) the run waits for one real turn of the process,
 * whoever started it and whether or not it has a command run to check.
 */
export function automationStudioTurnBetweenSteps(step: number): Promise<void> | undefined {
  if ((step + 1) % AUTOMATION_STUDIO_STEPS_BETWEEN_TURNS !== 0) return undefined;
  return new Promise((resolve) => {
    oneTurn(() => resolve());
  });
}
