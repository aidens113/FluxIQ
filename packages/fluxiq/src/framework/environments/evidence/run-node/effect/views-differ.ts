import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import { ENVIRONMENT_NO_SELF_CHANGES, type EnvironmentSelfChangeMask } from "./mask.ts";
import { environmentViewsUnchanged } from "./unchanged.ts";

/** How two views of one session read against each other. */
export type EnvironmentViewsDiffer = "changed" | "by_itself" | "same";

/**
 * How two settled views differ, the nodes with these refs counting whole:
 * `changed`, beyond what the environment changes by itself; `by_itself`, only
 * there, which an act may have done as well; or they read the `same`.
 */
export function environmentViewsDiffer(rules: Pick<EnvironmentNodeRules, "attributes">, mask: EnvironmentSelfChangeMask, before: EnvironmentView, after: EnvironmentView, actedOn: ReadonlySet<string>): EnvironmentViewsDiffer {
  if (!environmentViewsUnchanged(rules, mask, before, after, actedOn)) return "changed";
  return environmentViewsUnchanged(rules, ENVIRONMENT_NO_SELF_CHANGES, before, after, actedOn) ? "same" : "by_itself";
}
