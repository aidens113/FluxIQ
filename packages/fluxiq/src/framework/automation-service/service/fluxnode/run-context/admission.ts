// What only Core can check of a run's `context` (t1114 I-1, I-2) before the run is admitted: the contract has
// already held its shape. A home project must exist; recordings given as evidence must be ones the build would
// take (in the home project, finished, described: `../../instruction-led/recordings.ts`), checked now so a run
// is refused with nothing made rather than failing later; processing must be a description Core reads
// (`readAutomationStudioFlowTaskProcessing`), and a humanness a whole number (`humannessSchema`). Every client's run,
// the chat's included (`runtime/conversations/fluxnodes/run-request.ts`), is admitted here.

import { humannessSchema } from "@fluxiq/contracts/automation";
import type { FluxNodeRunContext as FluxNodeRunRequestContext } from "@fluxiq/contracts/fluxnode";
import { readAutomationStudioFlowTaskProcessing } from "../../../../../runtime/flow-authoring/draft/index.ts";
import type { AutomationStudioService } from "../../../service.ts";
import { supportingAutomationRecordings } from "../../instruction-led/index.ts";

/** Why the context cannot be honoured, in words for the caller; nothing when it can. */
export async function fluxNodeContextProblem(service: AutomationStudioService, context: FluxNodeRunRequestContext | undefined): Promise<string | undefined> {
  if (!context) return undefined;
  if (context.humanness !== undefined && !humannessSchema.safeParse(context.humanness).success) return "context.humanness must be a whole number from 0 to 100.";
  if (context.processing !== undefined && readAutomationStudioFlowTaskProcessing(context.processing) === undefined) return "context.processing is not a data-processing description Core can read.";
  const home = context.home?.projectId;
  if (context.evidence && home === undefined) return "Recordings given as evidence belong to a project: name it as context.home.";
  if (context.flowId !== undefined && home === undefined) return "A Flow is bound in its project: give context.home with context.flowId.";
  if (home === undefined) return undefined;
  try { await service.projects.requireProject(home); }
  catch { return "No project has the id given as context.home."; }
  if (!context.evidence) return undefined;
  try { await supportingAutomationRecordings(home, [{ linkedRecordingIds: [...context.evidence.recordingIds] }], (recordingId) => service.getRecordingSession(recordingId, home)); }
  catch { return "A recording given as evidence cannot support this run: each must be in the home project, finished, and described."; }
  return undefined;
}
