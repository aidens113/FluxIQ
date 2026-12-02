// How the chat reaches the FluxNode service (t1114 I-5, I-10): the one way work the chat asks for is done.
// "FluxNodes are the only way to use FluxIQ Core ... clients simply wrap that" (user, 2026-11-30), so a chat
// message that asks for work becomes a FluxNode run, started in process through this port. The host binds it
// to the process's one FluxNode service (`programs/_shared/runtime.ts`, `conversations.bindFluxNodes`), which
// satisfies it structurally; a test binds a fake.
//
// Types only. `start` answers as soon as the run is under way; `get` reads it back, its result once it ended;
// `list`, where the binding offers it, is how a press on an attempt finds the run that attempt belongs to
// (`./run-of-attempt.ts`).

import type { FluxNodeListRunsQuery, FluxNodeListRunsResponse, FluxNodeRunRequest, FluxNodeRunStateBody } from "@fluxiq/contracts/fluxnode";
import type { FluxNodeCaller, FluxNodeServiceOutcome } from "../../../framework/automation-service/service/fluxnode/index.ts";

/** A run the chat started: what a turn's answer carries, so a client can follow it. */
export type AutomationStudioConversationFluxNodeRun = { runId: string; name: string };

/** The FluxNode service as the chat uses it, for any caller (I-10). */
export type AutomationStudioConversationFluxNodes = {
  start(caller: FluxNodeCaller, request: FluxNodeRunRequest): Promise<FluxNodeServiceOutcome<AutomationStudioConversationFluxNodeRun>>;
  get(caller: FluxNodeCaller, runId: string): Promise<FluxNodeServiceOutcome<FluxNodeRunStateBody>>;
  list?(caller: FluxNodeCaller, query: FluxNodeListRunsQuery): Promise<FluxNodeServiceOutcome<FluxNodeListRunsResponse>>;
};

/** The same, already bound to the person a command runs for (I-5): what a command's context holds. */
export type AutomationStudioConversationCommandFluxNodes = {
  start(request: FluxNodeRunRequest): Promise<FluxNodeServiceOutcome<AutomationStudioConversationFluxNodeRun>>;
  get(runId: string): Promise<FluxNodeServiceOutcome<FluxNodeRunStateBody>>;
  /** Absent where the binding offers no listing: a press on an attempt then cannot find a run to resume. */
  list?(query: FluxNodeListRunsQuery): Promise<FluxNodeServiceOutcome<FluxNodeListRunsResponse>>;
  /** The runtime of the environment serving a project (`./environments.ts`): what a run of a chat task names. Undefined where none is named. */
  runtimeOf(projectId: string): Promise<string | undefined>;
};
