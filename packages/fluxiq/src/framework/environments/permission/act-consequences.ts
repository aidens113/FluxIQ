import type { FluxNodeActClass } from "@fluxiq/contracts/fluxnode";
import { EnvironmentInvalidLastingActError } from "./invalid-lasting-act-error.ts";
import { automationStudioConsequencesInOrder, type AutomationStudioActionConsequence } from "../../../runtime/action-permission-requests/index.ts";

/**
 * The permission consequences one class of lasting act stands for. The same
 * table a FluxNode's scope is granted by (`automation-service/service/fluxnode/caller-options.ts`,
 * which does not export it), so what an environment declares is exactly what a
 * scope can grant.
 *
 * TEMPORARY COPY (t1113 decision T2). It is replaced by the act-class to
 * consequence table that t1114 exports from
 * `framework/automation-service/service/fluxnode/index.ts` (today the table
 * behind `fluxNodePermittedConsequences` in `caller-options.ts`). The lead
 * deletes this table at integration and `environmentActConsequences` reads
 * that export instead.
 */
const CONSEQUENCES: Readonly<Record<FluxNodeActClass, readonly AutomationStudioActionConsequence[]>> = Object.freeze({
  change: ["modify_existing", "create_new"],
  send: ["send_or_publish"],
  money: ["move_money"],
  delete: ["delete"]
});

/** The consequences of every class given, once each, in Core's order. A class not in the table throws: it is never read as "nothing". */
export function environmentActConsequences(classes: readonly FluxNodeActClass[]): AutomationStudioActionConsequence[] {
  return automationStudioConsequencesInOrder(classes.flatMap((act) => {
    const consequences = Object.hasOwn(CONSEQUENCES, act) ? CONSEQUENCES[act] : undefined;
    if (consequences === undefined) throw new EnvironmentInvalidLastingActError(`the act class ${JSON.stringify(act)} is not one Core knows.`);
    return consequences;
  }));
}
