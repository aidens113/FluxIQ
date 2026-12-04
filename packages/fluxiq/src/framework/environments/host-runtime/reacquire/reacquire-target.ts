import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { JsonValue } from "../../../../core/index.ts";
import type { AutomationStudioTargetReacquireAnswer, AutomationStudioTargetReacquireRequest } from "../../../../runtime/automation-host/contracts/index.ts";
import type { EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import type { EnvironmentNames } from "../../names/index.ts";
import { environmentFlowAction } from "../flow-action/index.ts";
import { sameEnvironmentItem } from "../item-identity/index.ts";
import { environmentActsAlike } from "./acts-alike.ts";

/**
 * The item a stale step was bound to, among what its source step read afresh,
 * by what it is and never by where it stood (`sameEnvironmentItem`):
 *
 * - `found`: exactly one of them is it, and acting on it would lastingly do no
 *   more than acting on the one the step was bound to (`environmentActsAlike`);
 * - `gone`: every one of them is another item;
 * - `unmatched`: more than one could be it, or one of them may be
 *   (`ambiguous`); or the step's own item has nothing to be told by
 *   (`unidentifiable`).
 *
 * A failure that leaves it open whether the step acted is never answered, so a
 * lasting act that may have landed is not made again on an item found afresh.
 */
export function reacquireEnvironmentTarget(context: { environment: Environment; rules: EnvironmentNodeRules; names: EnvironmentNames }, request: AutomationStudioTargetReacquireRequest): AutomationStudioTargetReacquireAnswer {
  const { stale, candidates, failure } = request;
  if (failure.effect === "ambiguous") return { outcome: "unmatched", reason: "ambiguous" };
  const found: JsonValue[] = [];
  let unclear = false;
  for (const candidate of candidates) {
    const sameness = sameEnvironmentItem(context.rules, stale, candidate);
    if (sameness === "unidentifiable") return { outcome: "unmatched", reason: "unidentifiable" };
    if (sameness === "same") found.push(candidate);
    else if (sameness === "unclear") unclear = true;
  }
  const only = found[0];
  if (only === undefined) return unclear || candidates.length === 0 ? { outcome: "unmatched", reason: "ambiguous" } : { outcome: "gone" };
  if (found.length > 1) return { outcome: "unmatched", reason: "ambiguous" };
  const step = environmentFlowAction(context.environment, context.names, request.node);
  if (step !== undefined && !environmentActsAlike(context, step, stale, only)) return { outcome: "unmatched", reason: "ambiguous" };
  return { outcome: "found", value: only };
}
