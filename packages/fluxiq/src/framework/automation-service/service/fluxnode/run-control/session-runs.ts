// The runtime sessions a run's attempt works under (t1114 I-2 `control`): every activity Core tells about a
// run on the run's own project and Flow names one (the chat's own stream, `runtime/activity/`). They are kept on
// the run, newest last, so a person's take over finds the session that is live now.

import type { ClientGatewayActivity } from "@fluxiq/contracts/client-gateway";
import { automationStudioActivityHub } from "../../../../../runtime/activity/index.ts";
import type { FluxNodeRun } from "../fluxnode-run.ts";

/** Keeps `run.sessionRunIds` up to date until the answer is called. */
export function fluxNodeSessionRuns(run: FluxNodeRun, on: { projectId: string; flowId: string }): () => void {
  return automationStudioActivityHub.subscribe((event: ClientGatewayActivity) => {
    const { subject } = event;
    if (subject.kind !== "run" || subject.projectId !== on.projectId || subject.flowId !== on.flowId) return;
    const at = run.sessionRunIds.indexOf(subject.id);
    if (at === run.sessionRunIds.length - 1 && at >= 0) return;
    if (at >= 0) run.sessionRunIds.splice(at, 1);
    run.sessionRunIds.push(subject.id);
  });
}
