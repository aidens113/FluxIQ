import { checkEnvironmentView, environmentViewWithoutSecrets } from "@fluxiq/contracts/environment-nodes";
import type { ClientGatewayActionResult } from "@fluxiq/contracts/client-gateway";
import type { ClientGatewayTraceStateSaid, ClientGatewayTraceStateSight } from "../../../../client-gateway/index.ts";
import type { EnvironmentNames } from "../../names/index.ts";
import { environmentActionReply, isEnvironmentView } from "../../views/index.ts";
import type { EnvironmentWithTrace } from "./environment.ts";
import { EnvironmentSight } from "./sight.ts";

/**
 * The view a recorded message carries for this environment, as the live view store would keep it
 * (`../../views/view-store.ts`): its shape and then the definition checked, secret values left
 * out. A view the live store refused was never what the client was taken to show, so it says
 * nothing here either, and the last good one stands. Its place is the environment's own
 * (`trace.place`), else the whole view.
 */
export function environmentSightReader(environment: EnvironmentWithTrace, names: EnvironmentNames): (said: ClientGatewayTraceStateSaid) => ClientGatewayTraceStateSight | undefined {
  return ({ from, payload }) => {
    const said = from === "answer" ? environment.result(environmentActionReply(payload as unknown as ClientGatewayActionResult)).view : updatedView(payload, names);
    if (!isEnvironmentView(said)) return undefined;
    const view = environmentViewWithoutSecrets(said);
    if (!checkEnvironmentView(environment, view).ok) return undefined;
    const state = new EnvironmentSight(view);
    return { position: environment.trace?.place?.(view) ?? state.digest, state };
  };
}

/** What a state update carries as its view, when the update is this environment's. */
function updatedView(payload: unknown, names: EnvironmentNames): unknown {
  const metadata = field(payload, "metadata");
  if (field(metadata, "domainId") !== names.domainId || field(metadata, "inputId") !== names.viewInput) return undefined;
  return field(field(payload, "state"), "view");
}

function field(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>)[name] : undefined;
}
