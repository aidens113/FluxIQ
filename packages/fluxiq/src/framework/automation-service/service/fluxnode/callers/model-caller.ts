// Whose key pays for a run's model calls (t1114 I-2): a person caller's own, through their authenticated
// session, whichever client the person came through (the chat's own work is a FluxNode run too,
// `runtime/conversations/fluxnodes/`); the local owner's, the service's configured caller.

import type { AutomationStudioLlmModelCaller } from "../../../../../runtime/llm/index.ts";
import type { FluxNodeCaller } from "../fluxnode-service.ts";

export function fluxNodeModelCaller(caller: FluxNodeCaller, owner: AutomationStudioLlmModelCaller): AutomationStudioLlmModelCaller {
  return caller.principal === "person" ? { actorUserId: caller.actorUserId, actorSessionId: caller.actorSessionId } : owner;
}
