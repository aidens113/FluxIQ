import type { EnvironmentNode, EnvironmentNodeAttributeMap, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioEffectCheckResult } from "../../../../../engine/automation/index.ts";
import type { EnvironmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import { environmentActSign } from "./act-sign.ts";
import { environmentActTargetNodes } from "./act-targets.ts";
import type { EnvironmentSelfChangeMask } from "./mask.ts";
import { environmentViewsEffect } from "./views-effect.ts";

/**
 * What became of an act whose answer was lost, by the view it was made in and
 * the newest one:
 *
 * - A lasting act has `landed` only by a sign that nothing but the act explains
 *   (`environmentActSign`). Everything else is `unknown`: a view that changed
 *   otherwise, however much, may have changed for another reason, and one that
 *   did not proves nothing, since what it did may show nowhere. It is then never
 *   made again and never taken as done.
 * - An act that does not last, and that is over, has `landed` where the view changed at all, and is
 *   `not_landed` where the client has settled since and nothing did. Where that
 *   cannot be told (`environmentViewsEffect`), it is `unknown`.
 */
export function environmentLostActEffect(input: {
  rules: EnvironmentNodeRules;
  mask: EnvironmentSelfChangeMask;
  before: EnvironmentView;
  after: EnvironmentView | undefined;
  targets: Readonly<Record<string, EnvironmentNodeAttributeMap>>;
  lasting: boolean;
}): AutomationStudioEffectCheckResult {
  const { rules, mask, before, after } = input;
  if (after === undefined || after === before || !after.settled) return "unknown";
  const targets = environmentActTargetNodes(rules, before, input.targets);
  if (targets === undefined) return "unknown";
  if (input.lasting) return environmentActSign(rules, mask, before, after, targets) ? "landed" : "unknown";
  return LOST[environmentViewsEffect(rules, mask, before, after, refsOf(targets))];
}

const LOST = Object.freeze({ changed: "landed", nothing: "not_landed", unknown: "unknown" } as const);

function refsOf(nodes: readonly EnvironmentNode[]): Set<string> {
  return new Set(nodes.map(({ ref }) => ref));
}
