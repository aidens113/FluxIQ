import { ClientGatewayCommandContext } from "../../../client-gateway/index.ts";
import { automationStudioActivityRunScope } from "../../../runtime/automation-activity/index.ts";
import { automationStudioEvidenceBuildScope } from "../../../runtime/llm/index.ts";
import type { EnvironmentDispatchRequest } from "./dispatcher.ts";

/**
 * The project whose captures a step's streamed rows are kept in: the one the
 * caller says, else the command's own owner, else the build or the run the step
 * is dispatched in, which is who the gateway lets its client write them for.
 * Undefined outside all of them, where no client may stream rows either.
 */
export function environmentDispatchProject(request: Pick<EnvironmentDispatchRequest, "projectId" | "commandContext">): string | undefined {
  if (request.projectId !== undefined) return request.projectId;
  if (request.commandContext !== undefined) return ClientGatewayCommandContext.owner(request.commandContext).projectId;
  return automationStudioEvidenceBuildScope()?.projectId ?? automationStudioActivityRunScope()?.projectId;
}
