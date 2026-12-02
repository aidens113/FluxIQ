// The runtime a project's work runs in (t1114 B13 follow-up), for a FluxNode registered from one of its Flows: Core
// names no runtime of its own, so it is the one the environment serving the project declares, as the chat names it
// (`runtime/conversations/fluxnodes/environments.ts`).
//
// - A managed host pool serves exactly one runtime, its own: that one.
// - The process's registry (`fluxiq.runtimeBundles`), read for the project's domain: the runtime that environment names,
//   or none where it names none, and the run is refused in words rather than run in a guessed environment.
// - No registry: every run is in the service's bound environment, which a FluxNode's runtime only labels; the label
//   is the project's domain, else the instance's.

import type { AutomationStudioService } from "../../../service.ts";
import type { FluxNodeRuntimes } from "../runtime-view/index.ts";

export type FluxNodeProjectRuntimeSource = {
  service: Pick<AutomationStudioService, "projects">;
  runtimes?: FluxNodeRuntimes | undefined;
  hosts?: { domainId: string | null | undefined } | undefined;
  domainId?: string | null | undefined;
};

export function fluxNodeProjectRuntime(source: FluxNodeProjectRuntimeSource): (projectId: string) => Promise<string | undefined> {
  return async (projectId) => {
    if (source.hosts?.domainId) return source.hosts.domainId;
    const domainId = (await source.service.projects.findProjectSummary(projectId)).domainId ?? null;
    if (source.runtimes?.forDomain) return source.runtimes.forDomain(domainId).runtime;
    return domainId ?? source.domainId ?? undefined;
  };
}
