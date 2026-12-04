// Take over and hand back on a live attempt (t1114 B10c; I-2 `control`). The attempt opens its session's run on the
// service's run control while it works (`../../../run-control/`), as a Flow's run does, so a person's take over, from the
// panel or a FluxNode's `control`, holds it, and hand back lets it go on.
//
// - **Where it holds.** Before each call the attempt sends to the target (`../attempt/call-chain.ts`), and at each step of a saved
//   Flow's run (`../flow-run/`, its graph options' `runControl`). Never in the middle of a call: the call in flight
//   finishes first, as a run's step does. Core's own calls (the result's processing, the offline engine) touch
//   nothing on the target and are never held.
// - **How it is found.** A FluxNode finds the session a run works under by the run's activity on its project and Flow
//   (`../../fluxnode/run-control/session-runs.ts`). The attempt's rows are its build's, so as its run opens it says so
//   once under its session's own name, as a status alone: nothing is added to the chat.
// - **How it ends.** The attempt's last activity says its work ended, and that it was stopped where a Stop ended it.
// - **How a hold ends.** A hand back goes on from the page as the person left it. A held run that is stopped (the
//   person's Stop) ends the attempt as a person's Stop does. One held as long as its host allows parks instead
//   (t1131 H-3): its place is given back (`../attempt-in-flight/place.ts`), its row waits to be carried on, and the
//   session this segment ran under is ended as the attempt leaves, since the carry-on runs under its own.

import { automationStudioActivityStorage, emitAutomationStudioActivity, emitAutomationStudioActivityStatus } from "../../../../../runtime/activity/index.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "../attempt/index.ts";
import { AutomationStudioTaskAttemptPlace } from "../attempt-in-flight/index.ts";

type Run = Pick<AutomationStudioAnswerFirstAttemptRun, "input" | "runId" | "control" | "session">;

/** Opens the attempt's run on the service's run control (header); the answer closes it. Without a run control, nothing. */
export function automationStudioAnswerFirstOpenRunControl(run: Run): () => void {
  const registry = run.input.runControl;
  if (!registry) return () => undefined;
  const { projectId, flowId } = run.input;
  const signal = run.input.cancellation.signal();
  run.control = registry.open(projectId, run.runId, signal);
  AutomationStudioTaskAttemptPlace.of(run.input.owner)?.whenParked(() => run.session.end("cancelled"));
  const scope = { kind: "run" as const, id: run.runId, projectId, flowId };
  automationStudioActivityStorage.run({ scope, pending: false }, () => emitAutomationStudioActivityStatus({ label: "Working on the task", status: null, phase: "exploring" }));
  return () => {
    registry.close(projectId, run.runId);
    run.control = undefined;
    automationStudioActivityStorage.run({ scope, pending: false }, () => emitAutomationStudioActivity({ phase: "done", label: "The task's work ended", final: true, ...(signal?.aborted ? { stopped: true } : {}) }));
  };
}
