// A person's stop, pause and resume of a FluxNode run reach Core over HTTP, outside the run's own async context, so each is
// written as a control event into the open trace episode of the run's Flow, before it takes effect. The attempt opens that
// episode (`runtime/recording/gateway-trace/wiring/build-activity.ts`); a Flow's episodes are listed outermost first, and the
// attempt's is the one the person's input belongs to. Nothing is written with tracing off, or when no episode is open.

import { AutomationStudioGatewayTraceInstallation } from "../../../../../runtime/recording/gateway-trace/index.ts";
import type { FluxNodeRun } from "../fluxnode-run.ts";

/** What the person did: a Stop (and whether it was theirs), a take over (the run's pause) or a hand back (its resume). */
export type FluxNodeRunTraceControl =
  | { action: "cancel"; reason: string | null; byPerson: boolean }
  | { action: "pause"; holder: "person"; reason: string }
  | { action: "resume"; afterManualAction: true };

/** Records `control` on `run`'s open episode, in the same `run_control` event a stop, pause and resume were always written as. */
export function fluxNodeRecordRunControl(run: Pick<FluxNodeRun, "runId" | "target">, control: FluxNodeRunTraceControl): void {
  const episodes = AutomationStudioGatewayTraceInstallation.current();
  const { projectId, flowId } = run.target;
  const episode = episodes?.registry.byFlow(projectId, flowId)[0];
  if (episodes === undefined || episode === undefined) return;
  episodes.recordControl({ type: "run_control", payload: { ...control, projectId, flowId, runId: run.runId } }, episode);
}
