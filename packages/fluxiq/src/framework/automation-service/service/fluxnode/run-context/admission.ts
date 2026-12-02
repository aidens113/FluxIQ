// What only Core can check of a run's `context` (t1114 I-1, I-2) before the run is admitted: the contract has
// already held its shape. A home project must be one the caller may work in (`../homes/home-refusal.ts`: for a person,
// a project they may use; for the local owner, one that exists); recordings given as evidence must be ones the build
// would take (in the home project, finished, described: `../../instruction-led/recordings.ts`), checked now so a run
// is refused with nothing made rather than failing later; processing must be a description Core reads
// (`readAutomationStudioFlowTaskProcessing`), and a humanness a whole number (`humannessSchema`). Every client's run,
// the chat's included (`runtime/conversations/fluxnodes/run-request.ts`), is admitted here.

import { humannessSchema } from "@fluxiq/contracts/automation";
import type { FluxNodeRunContext as FluxNodeRunRequestContext } from "@fluxiq/contracts/fluxnode";
import { readAutomationStudioFlowTaskProcessing } from "../../../../../runtime/flow-authoring/draft/index.ts";
import type { AutomationStudioService } from "../../../service.ts";
import { supportingAutomationRecordings } from "../../instruction-led/index.ts";
import type { FluxNodeCaller, FluxNodeServiceRefusal } from "../fluxnode-service.ts";
import { fluxNodeHomeRefusal, type FluxNodeHomeSource } from "../homes/index.ts";

export type FluxNodeContextSource = FluxNodeHomeSource & { service: Pick<AutomationStudioService, "projects" | "getRecordingSession"> };

/** Why the context cannot be honoured for this caller, in words for them; nothing when it can. */
export async function fluxNodeContextRefusal(given: FluxNodeContextSource, caller: FluxNodeCaller, context: FluxNodeRunRequestContext | undefined): Promise<FluxNodeServiceRefusal | undefined> {
  if (!context) return undefined;
  const problem = (message: string): FluxNodeServiceRefusal => ({ code: "invalid_request", message });
  if (context.humanness !== undefined && !humannessSchema.safeParse(context.humanness).success) return problem("context.humanness must be a whole number from 0 to 100.");
  if (context.processing !== undefined && readAutomationStudioFlowTaskProcessing(context.processing) === undefined) return problem("context.processing is not a data-processing description Core can read.");
  const home = context.home?.projectId;
  if (context.evidence && home === undefined) return problem("Recordings given as evidence belong to a project: name it as context.home.");
  if (context.flowId !== undefined && home === undefined) return problem("A Flow is bound in its project: give context.home with context.flowId.");
  if (home === undefined) return undefined;
  const unhomed = await fluxNodeHomeRefusal(given, caller, home, "context.home");
  if (unhomed) return unhomed;
  if (!context.evidence) return undefined;
  const { service } = given;
  try { await supportingAutomationRecordings(home, [{ linkedRecordingIds: [...context.evidence.recordingIds] }], (recordingId) => service.getRecordingSession(recordingId, home)); }
  catch { return problem("A recording given as evidence cannot support this run: each must be in the home project, finished, and described."); }
  return undefined;
}
