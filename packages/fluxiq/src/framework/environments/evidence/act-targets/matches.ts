import type { AutomationStudioAttemptActTargets } from "../../../../runtime/answer-first/act-record/index.ts";
import { ENVIRONMENT_NODE_COMPARISON_CALIBRATION as CALIBRATION, ENVIRONMENT_NODE_IDENTITY_DEFAULTS, environmentNodeWeightedAttributes, type EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";

type Evidence = Parameters<AutomationStudioAttemptActTargets["matches"]>[1];

/**
 * Whether the environment's matching would find one of two saved nodes as the
 * other, place apart: their score reaches `sameNodeAt`, as a node found again
 * must. What both hold alike counts its weight, a text or a kind that reads
 * otherwise counts against by as much as the matching charges one that shares
 * nothing (how alike two texts are is not kept), and what only one holds counts
 * as a miss. An exact value that differs names another node.
 */
export function environmentActNodesMatch(rules: EnvironmentNodeRules, { agree, differ, exactDiffers, held }: Evidence): boolean {
  if (exactDiffers || agree.length === 0) return false;
  const weighted = environmentNodeWeightedAttributes(rules.attributes);
  const sum = (names: readonly string[], of: (attribute: (typeof weighted)[number]) => number): number => weighted.reduce((total, attribute) => total + (names.includes(attribute.name) ? of(attribute) : 0), 0);
  const possible = Math.max(...held.map((names) => sum(names, ({ weight }) => weight)));
  if (possible === 0) return true;
  const score = sum(agree, ({ weight }) => weight) + sum(differ, ({ weight, declaration }) => weight * against(declaration.compare));
  return score / possible >= (rules.identity.sameNodeAt ?? ENVIRONMENT_NODE_IDENTITY_DEFAULTS.sameNodeAt);
}

/** What a value that reads otherwise counts against, by how it is compared. */
function against(compare: EnvironmentNodeRules["attributes"][string]["compare"]): number {
  if (compare === "loose") return CALIBRATION.loose.against;
  if (compare === "set") return CALIBRATION.set.against;
  if (compare === "pairs") return 0;
  return CALIBRATION.text.against;
}
