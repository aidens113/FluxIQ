// The FluxNode port bound to one caller (I-5), as a command's context holds it, with the environments that say
// which runtime a project's work runs in (`./environments.ts`). With no service bound every call is refused in plain
// words: a chat with no way to run work says so, and never acts some other way. With no environments bound, no
// runtime is named.

import type { FluxNodeCaller } from "../../../framework/automation-service/service/fluxnode/index.ts";
import type { AutomationStudioConversationEnvironments } from "./environments.ts";
import type { AutomationStudioConversationCommandFluxNodes, AutomationStudioConversationFluxNodes } from "./port.ts";

const UNBOUND = { code: "internal", message: "This FluxIQ has no FluxNode service to run work through, so nothing was started." } as const;

export function automationStudioConversationBoundFluxNodes(port: AutomationStudioConversationFluxNodes | null, caller: FluxNodeCaller, environments: AutomationStudioConversationEnvironments | null = null): AutomationStudioConversationCommandFluxNodes {
  const runtimeOf = async (projectId: string) => (environments ? await environments.runtimeOf(projectId) : undefined);
  if (!port) return { start: async () => ({ ok: false, refusal: { ...UNBOUND } }), get: async () => ({ ok: false, refusal: { ...UNBOUND } }), runtimeOf };
  const list = port.list;
  return {
    start: async (request) => await port.start(caller, request),
    get: async (runId) => await port.get(caller, runId),
    ...(list ? { list: async (query: Parameters<typeof list>[1]) => await list.call(port, caller, query) } : {}),
    runtimeOf
  };
}
