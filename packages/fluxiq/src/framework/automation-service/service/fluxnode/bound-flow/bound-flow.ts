// The existing Flow a run is bound to (t1114 B13, `context.flowId`): a Flow a person made elsewhere, the panel's, run
// as itself rather than filed under a Flow of the FluxNode's own. It must be in the run's home project (a Flow of
// another project is not found there), one a run may write (a canonical Flow, not a read-only legacy task or routine),
// and no other FluxNode's or pipeline's; and a name that already lives in another Flow there keeps it, since a home
// project holds one Flow per name. Registering then says on the Flow which FluxNode it is (`../owner-flows.ts`).

import type { AutomationStudioService } from "../../../service.ts";
import { FluxNodeBoundFlowRefused } from "./bound-flow-refused.ts";

export type FluxNodeBoundFlowAt = {
  projectId: string;
  name: string;
  flowId: string;
  /** The Flow the name already lives in there, when it does. */
  ownFlowId?: string | undefined;
};

export async function fluxNodeBoundFlow(service: Pick<AutomationStudioService, "listFlows" | "getFlow">, at: FluxNodeBoundFlowAt): Promise<Awaited<ReturnType<AutomationStudioService["getFlow"]>>> {
  if (at.ownFlowId !== undefined && at.ownFlowId !== at.flowId) throw new FluxNodeBoundFlowRefused(`The FluxNode "${at.name}" already lives in another Flow of this project. Run it by its name, or bind this Flow under another name.`);
  const entry = (await service.listFlows(at.projectId)).find((listed) => listed.flow.flowId === at.flowId);
  if (!entry) throw new FluxNodeBoundFlowRefused("No Flow with the id given as context.flowId is in the project given as context.home.");
  if (entry.readOnly) throw new FluxNodeBoundFlowRefused("The Flow given as context.flowId is a read-only legacy task or routine, so a run cannot work in it.");
  const flow = await service.getFlow(at.projectId, at.flowId);
  const said = flow.metadata?.fluxNode;
  if (typeof said === "object" && said !== null && !Array.isArray(said)) {
    if (said.pipeline !== undefined) throw new FluxNodeBoundFlowRefused("The Flow given as context.flowId is a pipeline's, so a FluxNode cannot run in it.");
    if (typeof said.name === "string" && said.name !== at.name) throw new FluxNodeBoundFlowRefused(`The Flow given as context.flowId is the FluxNode "${said.name}". Run it by that name.`);
  }
  return flow;
}
