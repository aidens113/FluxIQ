// A person's take over and hand back of a FluxNode run (t1114 I-2 `control`), on the service's own run
// control, as the panel's Take over and Hand back do (`programs/automation-studio/api/handlers/run-control.ts`):
// `take_over` holds the run's live session at its next step with the person holding it; `hand_back` lets it
// go on after the person's own steps, through the instruction authority, which checks the Flow still has
// instructions to go on with.
//
// A run whose attempt is not at a step that can be held here (exploring, waiting on a question, between
// sessions) is refused in words: nothing was held, and pressing again later may find a step. A run whose
// host took its place back, held or waiting for an answer, has parked (`./parked-words.ts`), and is told to be resumed.

import type { FluxNodeRunControl } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioService } from "../../../service.ts";
import type { FluxNodeRun } from "../fluxnode-run.ts";
import type { FluxNodeServiceRefusal } from "../fluxnode-service.ts";
import { FLUXNODE_PARKED } from "./parked-words.ts";
import { fluxNodeRecordRunControl } from "./trace.ts";

const PARKED = "This run was set aside, so there is nothing left to hand back. Resume it, and it goes on from how things stand now.";
const NOT_LIVE = "Nothing in this run is at a step that can be handed over right now. Try again when it is running its steps.";

export async function fluxNodeRunControl(service: Pick<AutomationStudioService, "runControl" | "instructionAuthority">, run: FluxNodeRun, request: FluxNodeRunControl): Promise<FluxNodeServiceRefusal | undefined> {
  if (run.result?.waitingFor?.startsWith(FLUXNODE_PARKED)) return { code: "run_ended", message: PARKED };
  if (run.result) return { code: "run_ended", message: "This run has already ended." };
  const projectId = run.target.projectId;
  const live = [...run.sessionRunIds].reverse().find((sessionRunId) => service.runControl.snapshot(projectId, sessionRunId) !== null);
  if (live === undefined) return { code: "invalid_request", message: NOT_LIVE };
  if (request.action === "take_over") {
    const reason = "A person took the run over.";
    fluxNodeRecordRunControl(run, { action: "pause", holder: "person", reason });
    const held = service.runControl.pause(projectId, live, { holder: "person", reason });
    return held ? undefined : { code: "invalid_request", message: NOT_LIVE };
  }
  fluxNodeRecordRunControl(run, { action: "resume", afterManualAction: true });
  const resumed = await service.instructionAuthority.resume(projectId, live, { afterManualAction: true });
  return resumed ? undefined : { code: "invalid_request", message: NOT_LIVE };
}
