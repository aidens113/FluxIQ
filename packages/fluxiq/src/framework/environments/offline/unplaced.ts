import { environmentNodeParamSites, type Environment } from "@fluxiq/contracts/environment-nodes";
import { CLIENT_GATEWAY_TRACE_STATE_UNPLACED } from "../../../client-gateway/index.ts";
import type { EnvironmentClientPort } from "../client/index.ts";
import type { EnvironmentDispatchRequest } from "../dispatch/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import type { EnvironmentViewStore } from "../views/index.ts";

/**
 * Tells the recording standing in for the client that a step looked for its targets in the view it
 * shows and found none to act on: where the step names them, and nothing of what they are. Nothing
 * is done, and the step's own refusal stands whatever the recording answers.
 */
export async function sayEnvironmentTargetsUnplaced(context: { environment: Environment; names: EnvironmentNames; store: EnvironmentViewStore; port: EnvironmentClientPort }, request: EnvironmentDispatchRequest): Promise<void> {
  const name = context.names.actionOf(request.outputId);
  const action = name === undefined ? undefined : context.environment.actions[name];
  const [sessionId] = context.store.sessions();
  if (action === undefined || sessionId === undefined) return;
  const fields = environmentNodeParamSites(action, request.parameters).map(({ path }) => `parameters.${path}`);
  await context.port.execute(sessionId, { actionType: request.outputId, parameters: {}, lasting: false, metadata: { [CLIENT_GATEWAY_TRACE_STATE_UNPLACED]: { fields } } });
}
