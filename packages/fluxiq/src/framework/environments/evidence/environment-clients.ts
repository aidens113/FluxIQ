import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { AutomationRuntimeClients } from "../../automation-service/service/answer-first/client-wait/index.ts";
import type { EnvironmentViewStore } from "../views/index.ts";

/**
 * The environment's clients, as a run that acts through them waits for one (`answer-first/client-wait/`): connected while
 * any ready session has sent the environment a view, and, with none, the plain words for a person to connect one, by the
 * environment's own title. Two or more are connected; which of them acts is chosen where the act is.
 */
export function environmentClients(environment: Environment, store: Pick<EnvironmentViewStore, "sessions">): AutomationRuntimeClients {
  const article = /^[aeiou]/iu.test(environment.title) ? "an" : "a";
  return { connect: `Connect ${article} ${environment.title} client, then carry this on.`, connected: () => store.sessions().length > 0 };
}
