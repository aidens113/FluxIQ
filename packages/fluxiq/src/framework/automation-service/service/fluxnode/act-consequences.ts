// What each act class of a FluxNode's scope permits, as Core's lasting consequences (t1114 I-10, T2): the one
// table a spec's `scope.acts`, a run's start question and any client that shows a person what a FluxNode may do
// read the classes through (`./caller-options.ts`).

import type { FluxNodeActClass } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioActionConsequence } from "../../../../runtime/action-permission-requests/index.ts";

export const FLUXNODE_ACT_CONSEQUENCES: Readonly<Record<FluxNodeActClass, readonly AutomationStudioActionConsequence[]>> = Object.freeze({
  change: Object.freeze(["modify_existing", "create_new"] as const),
  send: Object.freeze(["send_or_publish"] as const),
  money: Object.freeze(["move_money"] as const),
  delete: Object.freeze(["delete"] as const)
});
