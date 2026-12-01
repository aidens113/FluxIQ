// Building, exploring and improving a Flow as a run of its FluxNode, and waiting for the run to end. Lives beside the run
// pieces it is made of, so the runtime commands and the authoring panels can both use it without importing each other.
//
// Binding: all three use the SDK's `startFlowRun(flowId, home, ...)`, the run request's `flow` variant, so the run is
// of the Flow on screen. The Flow's goal is what its instructions say (the exploration's words are saved as its
// generation instruction before the run, an improvement's as a runtime instruction), and Core reads it from the Flow.

import { followFlowRun } from "./follow-flow-run";
import { runEndingLine } from "./ending-line";
import { panelFluxNodeClient, type PanelFluxNodeClient } from "./panel-client";
import type { PanelPersonAnswer, PanelPersonNeeded, PanelRunEvent, PanelRunResult } from "./run-types";
import { startFlowRun } from "./start-flow-run";

/** The three things a person asks of a Flow's FluxNode: build it from its instructions, explore the site anew, improve what it has. */
export type FlowAuthoringKind = "build" | "explore" | "improve";

/** What a build, exploration or improvement is asked with. `start` is the address it begins on, needed only where the Flow keeps none. */
export type FlowAuthoringRequest = {
  projectId: string;
  flowId: string;
  start?: string | undefined;
  /** How a moment that needs the person is answered; without it the run waits and ends waiting for them. */
  askPerson?(event: PanelPersonNeeded): Promise<PanelPersonAnswer>;
  onEvent?(event: PanelRunEvent): void;
};

/** How it came out: the run's ending in one plain line, or why it could not be started. */
export type FlowAuthoringAnswer =
  | { ok: true; line: string; flowId: string; result: PanelRunResult }
  | { ok: false; error: string };

/**
 * Builds, explores or improves a Flow by running its FluxNode, and waits for the run to end. There is no other
 * way in: a build is a FluxNode run through the SDK client with the panel session, never a request of its own.
 * An exploration starts fresh (`mode: "explore"`), the others replay what is learned and repair or extend it.
 */
export async function authorFlowByRun(kind: FlowAuthoringKind, request: FlowAuthoringRequest, client?: PanelFluxNodeClient): Promise<FlowAuthoringAnswer> {
  try {
    const connected = client ?? await panelFluxNodeClient();
    const started = await startFlowRun(connected, {
      projectId: request.projectId,
      flowId: request.flowId,
      start: request.start,
      mode: kind === "explore" ? "explore" : "auto"
    });
    if (!started.ok) return { ok: false, error: started.error };
    const result = await followFlowRun(connected, started.run.runId, {
      ...(request.askPerson ? { askPerson: request.askPerson } : {}),
      ...(request.onEvent ? { onEvent: request.onEvent } : {})
    });
    return { ok: true, line: runEndingLine(result), flowId: result.flowId, result };
  } catch (failure) {
    return { ok: false, error: failure instanceof Error && failure.message ? failure.message : "The run could not be completed." };
  }
}
