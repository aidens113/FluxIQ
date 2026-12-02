// The run a named Flow is, for "run it", "it should also ..." and building a Flow again (I-5, D7): that Flow, run as
// its FluxNode through a run request's `flow` (t1114 B13). The FluxNode service resolves it the one way every client
// gets it (`service/fluxnode/by-flow/`): a Flow that says which FluxNode it is runs as that one, and a Flow that says
// none is registered from its goal and the start its task kept, under the name the chat gives those words, bound to the
// Flow. The chat reads nothing of the Flow itself. Where the person is goes with it, as the start for a Flow that kept
// none.

import type { AutomationStudioConversationFluxNodeTask } from "./start-run.ts";

export function automationStudioConversationFlowTask(context: { startLocation: string | null }, flowId: string): AutomationStudioConversationFluxNodeTask {
  return { flow: { flowId, ...(context.startLocation ? { start: context.startLocation } : {}) } };
}
