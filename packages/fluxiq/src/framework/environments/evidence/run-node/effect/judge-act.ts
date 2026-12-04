import type { EnvironmentNodeAttributeMap, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioEffectCheckResult } from "../../../../../engine/automation/index.ts";
import type { EnvironmentViewStore } from "../../../views/index.ts";
import { environmentLostActEffect } from "./lost-act.ts";
import { environmentNextView } from "./next-view.ts";
import { EnvironmentSelfChanges } from "./self-changes.ts";

/** One act as it was made: the session and view it was made in, its targets' attributes by path, and whether its client said it is still running. */
export type EnvironmentMadeAct = { sessionId: string; before: EnvironmentView; targets: Readonly<Record<string, EnvironmentNodeAttributeMap>>; lasting: boolean; running?: true };

/** What an environment's views are judged with. */
export type EnvironmentActsJudged = { store: EnvironmentViewStore; rules: EnvironmentNodeRules };

/**
 * What became of an act whose answer was lost (`environmentLostActEffect`), by
 * the next view its client settles into, or, for a lasting act, by the first
 * that shows its sign, since a view that shows none settles nothing. One its
 * client says is still running is judged as a lasting act is: a view that does
 * not show it yet proves nothing, and one that changed may have for another reason.
 */
export async function environmentActLanded({ store, rules }: EnvironmentActsJudged, act: EnvironmentMadeAct, signal?: AbortSignal): Promise<AutomationStudioEffectCheckResult> {
  const mask = EnvironmentSelfChanges.of(store, rules).mask(act.sessionId);
  const strict = act.lasting || act.running === true;
  const became = (after: EnvironmentView | undefined) => environmentLostActEffect({ rules, mask, before: act.before, after, targets: act.targets, lasting: strict });
  return became(await environmentNextView(store, act.sessionId, (view) => view !== act.before && (!strict || became(view) === "landed"), signal));
}
