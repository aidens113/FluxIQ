// The environment a chat's work runs in (t1114 I-5, t1113): the runtime its FluxNode names. Core knows no runtime
// of its own (user, 2026-11-30: Core automates any environment and knows nothing of the web), so the runtime is the
// one the environment serving the conversation's project declares. That is the process's runtime-bundle registry
// (`fluxiq.runtimeBundles`, one bundle per environment, each naming its `runtime`), read for the project's own
// domain, or for no domain (the instance's bound environment) where the project has none.
//
// The host binds it (`conversations.bindEnvironments`). With nothing bound, no runtime is named, and a chat's work
// says so rather than guess one.

import type { AutomationStudioRuntimeBundles } from "../../automation-runtimes/index.ts";

/** What a chat's work asks of the environments: the runtime that serves a project, or undefined where none is named. */
export type AutomationStudioConversationEnvironments = {
  runtimeOf(projectId: string): Promise<string | undefined>;
};

/** The environments as the registry and the project store answer them: the project's domain, then that domain's environment. */
export function automationStudioConversationEnvironmentsOf(
  registry: Pick<AutomationStudioRuntimeBundles, "forDomain">,
  projects: { findProjectSummary(projectId: string): Promise<{ domainId?: string | null | undefined }> }
): AutomationStudioConversationEnvironments {
  return {
    async runtimeOf(projectId) {
      const project = await projects.findProjectSummary(projectId);
      return registry.forDomain(project.domainId ?? null).runtime;
    }
  };
}
