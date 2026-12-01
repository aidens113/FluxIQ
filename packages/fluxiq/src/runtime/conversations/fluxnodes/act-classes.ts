// The lasting acts a chat task declared (`../instructions/acts.ts`, Core's consequence classes), as the
// FluxNode act classes its scope names (`@fluxiq/contracts/fluxnode`, `FLUXNODE_ACT_CLASSES`). The run asks its one
// permission question about them when it starts (`context.confirmActs: "at_start"`), exactly as the chat did.
// The table is the inverse of the FluxNode service's own (`service/fluxnode/caller-options.ts`); a class with no
// FluxNode counterpart is not a lasting act there and is left out.

import { FLUXNODE_ACT_CLASSES, type FluxNodeActClass } from "@fluxiq/contracts/fluxnode";

const CLASS_OF: Readonly<Record<string, FluxNodeActClass>> = Object.freeze({
  modify_existing: "change",
  create_new: "change",
  send_or_publish: "send",
  move_money: "money",
  delete: "delete"
});

/** The act classes, in the contract's order, each once. */
export function automationStudioConversationFluxNodeActs(consequences: readonly string[] | undefined): FluxNodeActClass[] {
  const named = new Set((consequences ?? []).flatMap((consequence) => (Object.hasOwn(CLASS_OF, consequence) ? [CLASS_OF[consequence]!] : [])));
  return FLUXNODE_ACT_CLASSES.filter((act) => named.has(act));
}
