// A resume that carries an attempt on (t1114 B14; user: "Carry on" continues the attempt with added budget, and never
// starts a fresh attempt that spends a new run's whole budget). A resume handle names a run that ended with its
// budget gone, waiting for a person, or stopped by a person. Where that run's attempt is known (`attemptId` on its
// result), the resumed run is launched inside the carry-on decision (`../../answer-first/carry-on/`):
//
// - **The decision claims the attempt first**, so two resumes at once cannot both go on with it, and decides whether
//   it may go on. A refusal starts nothing and changes nothing, and is told in the decision's own plain words.
// - **The run is launched inside the decision's scope**, so the attempt's opening and its purse read the hold: the same
//   attempt id, act record, steps, what it tried and its rows, with a purse of what was left plus what was added.
// - **The scope is held until the run's work is over**, as the decision needs: a run that never reaches its attempt (a
//   setup step, a stop before it opened) puts the attempt's row back as it was. `released` is told once that is done, and
//   only then is the run told as ended, so whoever resumes it at once finds an attempt nobody holds (t1131 finding 13).
//
// The decision is reached by a dynamic import, as the evidence reaches the attempt store (`../evidence/`): a static one
// would close a module cycle through the attempt, which the service's barrel already reaches.

import type { AutomationStudioService } from "../../../service.ts";

/** The attempt a resumed run carries on, and the dollars the resume adds to it. */
export type FluxNodeCarriedAttempt = { projectId: string; attemptId: string; addUsd: number };

/** What the decision said: the launched run, or why nothing was started, in words a person reads and the decision's code. */
export type FluxNodeCarriedLaunch<L> = { launched: L; budgetUsd: number } | { refused: { code: string; say: string } };

/**
 * Launches the resumed run through the carry-on decision. `launch` starts the run (and answers at once); `ended`
 * resolves once that run's work is over, which is how long the attempt's scope is held, and `released` is told once it
 * no longer is. A `launch` that throws rejects here.
 */
export async function fluxNodeCarriedLaunch<L>(service: AutomationStudioService, at: FluxNodeCarriedAttempt, launch: () => Promise<L>, ended: (launched: L) => Promise<void>, released: () => void = () => undefined): Promise<FluxNodeCarriedLaunch<L>> {
  const { automationStudioAnswerFirstCarryOn } = await import("../../answer-first/carry-on/index.ts");
  let told!: (outcome: { launched: L } | { threw: unknown }) => void;
  const launched = new Promise<{ launched: L } | { threw: unknown }>((resolve) => { told = resolve; });
  const ports = { paths: service.projectPaths, flows: service.flowPaths, projects: service.projects };
  const pressed = await automationStudioAnswerFirstCarryOn(service, ports, { projectId: at.projectId, attemptId: at.attemptId, addUsd: at.addUsd }, async () => {
    let run: L;
    try {
      run = await launch();
    } catch (error) {
      told({ threw: error });
      throw error;
    }
    told({ launched: run });
    await ended(run);
  });
  if (!pressed.ok) return { refused: { code: pressed.refused, say: pressed.say } };
  void pressed.finished.then(released, released);
  const outcome = await launched;
  if ("threw" in outcome) throw outcome.threw;
  return { launched: outcome.launched, budgetUsd: pressed.budgetUsd };
}
