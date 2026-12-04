import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import { environmentViewDigest, type EnvironmentViewStore } from "../../../views/index.ts";
import { environmentViewWithoutSelfChanges } from "./mask.ts";
import { EnvironmentSelfChanges } from "./self-changes.ts";

/** A view's digest without what the environment changes by itself, so a ticking node never makes an unchanged state look changed to Core's repeat guard. */
export function environmentStateDigest(context: { store: EnvironmentViewStore; rules: EnvironmentNodeRules }, sessionId: string, view: EnvironmentView): string {
  return environmentViewDigest(environmentViewWithoutSelfChanges(view, EnvironmentSelfChanges.of(context.store, context.rules).mask(sessionId)));
}
