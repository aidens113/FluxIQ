import type { AutomationStudioAttemptActTargets } from "../../../../runtime/answer-first/act-record/index.ts";
import { ENVIRONMENT_NODE_IDENTITY_DEFAULTS, environmentNodeScoreLeads, environmentNodeWeightedAttributes, type EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";

type Evidence = Parameters<AutomationStudioAttemptActTargets["same"]>[1];

/**
 * Whether two saved nodes are one as far as the environment's weights tell, place
 * apart. They are two where it contradicts itself on them (an exact or unweighted
 * `idFrom` value on both sides that differs), where the weight that differs is
 * enough for it to pick one over the other (`ambiguousWithin`), or where what they
 * share is too little to call them the same node at all (`sameNodeAt`). What only
 * one side holds says nothing.
 */
export function environmentActNodesAreOne(rules: EnvironmentNodeRules, { agree, differ, exactDiffers, held }: Evidence): boolean {
  if (exactDiffers || agree.length === 0) return false;
  const weights = new Map(environmentNodeWeightedAttributes(rules.attributes).map(({ name, weight }) => [name, weight]));
  const weightOf = (names: readonly string[]): number => names.reduce((sum, name) => sum + (weights.get(name) ?? 0), 0);
  const possible = Math.max(...held.map(weightOf));
  // Nothing weighted on either side but a place: the ids it is named by are all there is, and they agree.
  if (possible === 0) return true;
  const agreed = weightOf(agree);
  const compared = agreed + weightOf(differ);
  if (compared === 0 || agreed / possible < (rules.identity.sameNodeAt ?? ENVIRONMENT_NODE_IDENTITY_DEFAULTS.sameNodeAt)) return false;
  return !environmentNodeScoreLeads(1, agreed / compared, rules.identity.ambiguousWithin ?? ENVIRONMENT_NODE_IDENTITY_DEFAULTS.ambiguousWithin);
}
