// The clients of the runtime an attempt works in (`./runtime-clients.ts`), read where the attempt already finds its
// runtime: its evidence binding, else the host boundary its saved Flow runs on (`../../trial-ports/`). Read inside the
// attempt's own call, so a call that selected its runtime (`../../runtime-selection/`) is answered by that one.

import { AutomationStudioServiceTrialCollaboratorRegistry } from "../../trial-ports/index.ts";
import type { AutomationRuntimeClients, AutomationRuntimeClientsCarrier } from "./runtime-clients.ts";

export function automationStudioAnswerFirstClientsOf(input: { owner: object; binding: object | undefined }): AutomationRuntimeClients | undefined {
  const host = AutomationStudioServiceTrialCollaboratorRegistry.of(input.owner)?.executor().hostRuntime;
  return (input.binding as AutomationRuntimeClientsCarrier | undefined)?.clients ?? (host as AutomationRuntimeClientsCarrier | undefined)?.clients;
}
