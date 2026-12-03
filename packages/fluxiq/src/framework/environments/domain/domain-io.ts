import { environmentViewWithoutSecrets, withoutEnvironmentSecretValues, type Environment } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../core/index.ts";
import type { DomainIoRegistration, InputAdapter, IoEnvelope, OutputAdapter, OutputDispatchRequest, OutputDispatchResult } from "../../../io/index.ts";
import type { EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import { environmentDeclaredConsequences, type EnvironmentDispatchOutcome, type EnvironmentDispatchRequest } from "../dispatch/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { environmentRecordedAct } from "../recording/index.ts";
import type { EnvironmentViewStore } from "../views/index.ts";
import { environmentDomainRegistration } from "./domain-registration.ts";
import { environmentOutputDefinition } from "./output-definition.ts";

/**
 * The environment's IO: the view as a stream (secret values dropped before
 * anything can keep it), each recorded act as a stream on its action's
 * recorded input (read by the environment's mapper only once its secret
 * values are dropped, so no mapper can copy one on), and each action as a
 * request output that runs through the environment's dispatcher, as a saved
 * step's replay does.
 */
export function environmentDomainIo(input: { environment: Environment; rules: EnvironmentNodeRules; names: EnvironmentNames; store: EnvironmentViewStore; dispatch: (request: EnvironmentDispatchRequest) => Promise<EnvironmentDispatchOutcome> }): DomainIoRegistration {
  const { environment, rules, names, store, dispatch } = input;
  const inputs = environmentDomainRegistration(environment, names).manifest.inputs ?? [];
  let sequence = 0;
  const envelope = (ioId: string, payload: JsonObject, arrival: { sessionId: string; clientId: string; messageId: string; timestampMs: number }): IoEnvelope<JsonObject> => ({
    id: arrival.messageId, domainId: names.domainId, ioId, sequence: (sequence += 1), timestampMs: arrival.timestampMs, payload, metadata: { sessionId: arrival.sessionId, clientId: arrival.clientId }
  });
  const viewInput: InputAdapter<JsonObject> = {
    definition: inputs.find((definition) => definition.id === names.viewInput)!,
    mode: "stream",
    subscribe: (handler) => store.onView((arrival) => handler(envelope(names.viewInput, { view: environmentViewWithoutSecrets(arrival.view) as unknown as JsonObject }, arrival)))
  };
  const recordedInputs: InputAdapter<JsonObject>[] = inputs.filter((definition) => definition.role === "action" && definition.outputId !== undefined).map((definition) => ({
    definition,
    mode: "stream",
    subscribe: (handler) => store.onRecorded((arrival) => {
      const act = environmentRecordedAct(environment, rules, withoutEnvironmentSecretValues(arrival.event));
      if (act && names.recorded(act.action) === definition.id) handler(envelope(definition.id, { action: act.action, parameters: act.parameters }, arrival));
    }),
    outputBinding: { outputId: definition.outputId!, toPayload: (event) => (event.payload.parameters ?? {}) as JsonObject, confirmation: false }
  }));
  const outputs: OutputAdapter<JsonObject, JsonObject>[] = Object.entries(environment.actions).map(([name, action]) => {
    const outputId = names.action(name);
    const run = async (request: OutputDispatchRequest<JsonObject>): Promise<OutputDispatchResult<JsonObject>> => outputResult(outputId, await dispatch({ outputId, parameters: request.payload ?? {}, commandContext: request.commandContext, signal: request.signal, consequences: environmentDeclaredConsequences(request.metadata) }));
    return { definition: environmentOutputDefinition(names, name, action), mode: "request", dispatch: run, dispatchWithCommandContext: run };
  });
  return { domainId: names.domainId, inputs: [viewInput, ...recordedInputs], outputs };
}

function outputResult(outputId: string, outcome: EnvironmentDispatchOutcome): OutputDispatchResult<JsonObject> {
  return {
    ok: outcome.status === "succeeded",
    outputId,
    status: outcome.status,
    payload: outcome.payload,
    ...(outcome.error === undefined ? {} : { error: outcome.error }),
    ...(outcome.failure === undefined ? {} : { failure: outcome.failure }),
    ...(outcome.commandId === undefined ? {} : { metadata: { commandId: outcome.commandId } })
  };
}
