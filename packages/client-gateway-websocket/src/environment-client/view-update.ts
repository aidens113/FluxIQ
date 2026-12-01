import type { ClientGatewayStateUpdate } from "@fluxiq/contracts/client-gateway";
import type { JsonObject } from "@fluxiq/contracts/core";
import type { Environment, EnvironmentView } from "@fluxiq/contracts/environment-nodes";

/** The `client.state_update` payload that carries a view: the view as state, on the environment's `<id>.view` input. */
export function environmentViewUpdate(environment: Environment, view: EnvironmentView): ClientGatewayStateUpdate {
  return { state: { view: view as unknown as JsonObject }, metadata: { domainId: environment.id, inputId: `${environment.id}.view` } };
}
