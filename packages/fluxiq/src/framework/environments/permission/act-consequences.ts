import type { FluxNodeActClass } from "@fluxiq/contracts/fluxnode";
import { EnvironmentInvalidLastingActError } from "./invalid-lasting-act-error.ts";
import { automationStudioConsequencesInOrder, type AutomationStudioActionConsequence } from "../../../runtime/action-permission-requests/index.ts";
import { FLUXNODE_ACT_CONSEQUENCES } from "../../automation-service/service/fluxnode/index.ts";

/**
 * The consequences of every class given, once each, in Core's order, read from the one table a FluxNode's scope is
 * granted by (`FLUXNODE_ACT_CONSEQUENCES`), so what an environment declares is exactly what a scope can grant. A class
 * not in the table throws: it is never read as "nothing".
 */
export function environmentActConsequences(classes: readonly FluxNodeActClass[]): AutomationStudioActionConsequence[] {
  return automationStudioConsequencesInOrder(classes.flatMap((act) => {
    const consequences = Object.hasOwn(FLUXNODE_ACT_CONSEQUENCES, act) ? FLUXNODE_ACT_CONSEQUENCES[act] : undefined;
    if (consequences === undefined) throw new EnvironmentInvalidLastingActError(`the act class ${JSON.stringify(act)} is not one Core knows.`);
    return consequences;
  }));
}
