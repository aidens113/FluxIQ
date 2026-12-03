import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { FluxIQRuntimeAdapter, FluxIQRuntimeCommand, FluxIQRuntimeCommandResult, FluxIQRuntimeExecutionContext } from "../../../runtime/index.ts";
import { environmentDeclaredConsequences, type EnvironmentDispatchOutcome, type EnvironmentDispatchRequest } from "../dispatch/index.ts";
import type { EnvironmentNames } from "../names/index.ts";

/**
 * The runtime adapter: Core's runtime commands for the environment's actions
 * run through the same dispatcher as its IO outputs, so a step behaves the same
 * whichever path Core takes. It answers for its own actions only.
 */
export function environmentRuntimeAdapter(environment: Environment, names: EnvironmentNames, dispatch: (request: EnvironmentDispatchRequest) => Promise<EnvironmentDispatchOutcome>): FluxIQRuntimeAdapter {
  const outputIds = Object.keys(environment.actions).map((name) => names.action(name));
  const run = async (command: FluxIQRuntimeCommand, context: FluxIQRuntimeExecutionContext): Promise<FluxIQRuntimeCommandResult> => {
    const outputId = command.outputId ?? command.actionType ?? "";
    const outcome = await dispatch({ outputId, parameters: command.parameters ?? {}, commandContext: context.commandContext, signal: context.signal, timeoutMs: command.timeoutMs, consequences: environmentDeclaredConsequences(command.metadata) });
    return {
      commandId: command.commandId ?? outcome.commandId ?? `${outputId}.unsent`,
      status: outcome.status,
      payload: outcome.payload,
      ...(outcome.message === undefined ? {} : { message: outcome.message }),
      ...(outcome.error === undefined ? {} : { error: outcome.error }),
      ...(outcome.failure === undefined ? {} : { failure: outcome.failure })
    };
  };
  return {
    adapterId: names.adapterId,
    label: environment.title,
    transport: "direct",
    domainId: names.domainId,
    capabilities: () => [{ id: names.capability, label: environment.title, kind: "action", domainId: names.domainId, actionTypes: outputIds, outputIds }],
    canExecute: (command) => command.kind === "execute_action" && (command.domainId == null || command.domainId === names.domainId) && names.actionOf(command.outputId ?? command.actionType ?? "") !== undefined,
    execute: run,
    executeWithCommandContext: run
  };
}
