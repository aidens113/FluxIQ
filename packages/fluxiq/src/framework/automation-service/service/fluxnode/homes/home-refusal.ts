// Why a request may not work in the home project it names, or nothing when it may (t1114 phase B2): a run's
// `context.home`, the run that continues one, and `home` on an import or an export. A person works only in a project
// they may use (`./project-access.ts`), and the refusal reads the same whether the project is someone else's or does
// not exist, so it never says which ids exist. The local owner (open mode) needs only the project to exist.

import type { AutomationStudioService } from "../../../service.ts";
import type { FluxNodeCaller, FluxNodeServiceRefusal } from "../fluxnode-service.ts";
import type { FluxNodeProjectAccess } from "./project-access.ts";

export type FluxNodeHomeSource = {
  service: Pick<AutomationStudioService, "projects">;
  /** The panel's project access decision. Absent on a host that serves no people, where only the owner calls. */
  projectAccess?: FluxNodeProjectAccess | undefined;
};

/** Which field of the request named the home: a run's context, or an import's or export's own. */
export type FluxNodeHomeField = "context.home" | "home";

export async function fluxNodeHomeRefusal(given: FluxNodeHomeSource, caller: FluxNodeCaller, projectId: string, field: FluxNodeHomeField): Promise<FluxNodeServiceRefusal | undefined> {
  const exists = await projectExists(given.service, projectId);
  if (caller.principal !== "person") return exists ? undefined : { code: "invalid_request", message: `No project has the id given as ${field}.` };
  const refused: FluxNodeServiceRefusal = { code: "invalid_request", message: `No project you may use has the id given as ${field}.` };
  if (!exists) return refused;
  if (!given.projectAccess) return undefined;
  let allowed: boolean;
  try {
    allowed = await given.projectAccess(caller, projectId);
  } catch (error) {
    // Only the failure's kind is said: an access source's own words can carry private state.
    return { code: "internal", message: `Core could not check whether you may use that project (${error instanceof Error ? error.name : "unknown error"}), so nothing was done.` };
  }
  return allowed ? undefined : refused;
}

/** Whether the project is one this Core holds; a project index it cannot read holds none, as the request is then refused. */
async function projectExists(service: Pick<AutomationStudioService, "projects">, projectId: string): Promise<boolean> {
  try {
    await service.projects.requireProject(projectId);
    return true;
  } catch {
    return false;
  }
}
