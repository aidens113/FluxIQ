// What a FluxNode run did (t1114 B13, GET runs/{runId}/evidence), for a client that judges it or shows it: the
// run's state, events and result as the run holds them, and for the attempt its result names, what that attempt
// left (`./attempt-evidence.ts`). A run still going has made no attempt it can name yet, nor has one that stopped
// before its attempt began, nor a pipeline, whose map steps are runs of their own: their evidence has no attempts.
// Every secret input's value is withheld from it, as from every event and the result.

import type { FluxNodeAttemptEvidence, FluxNodeEvidenceGap, FluxNodeRunEvidence } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioService } from "../../../service.ts";
import type { FluxNodeRun } from "../fluxnode-run.ts";
import { fluxNodeAttemptEvidence } from "./attempt-evidence.ts";

/** `segmentsOf`: the attempt segments this Core's runs of an attempt ran (`../run-registry.ts`); a carried-on attempt's record names only its latest. */
export async function fluxNodeRunEvidence(service: AutomationStudioService, run: FluxNodeRun, segmentsOf: (attemptId: string) => readonly string[] = () => []): Promise<FluxNodeRunEvidence> {
  const state = run.state();
  const { result } = state;
  const projectId = result?.projectId ?? run.target.projectId;
  const gaps: FluxNodeEvidenceGap[] = [];
  const attempts: FluxNodeAttemptEvidence[] = [];
  if (result?.attemptId !== undefined) {
    const attempt = await fluxNodeAttemptEvidence(service, { projectId, attemptId: result.attemptId, flowId: result.flowId, segmentRunIds: segmentsOf(result.attemptId) }, gaps);
    if (attempt) attempts.push(attempt);
  }
  return run.withheld({
    runId: run.runId, name: state.name, ...(state.specHash === undefined ? {} : { specHash: state.specHash }), state: state.state, startedAt: state.startedAt, cost: state.cost,
    projectId, flowId: attempts[0]?.flowId ?? result?.flowId ?? run.target.flowId,
    ...(result ? { result } : {}),
    events: run.eventsAfter(0), attempts, gaps
  });
}
