import type { EnvironmentNode, EnvironmentNodeAttributeMap, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentViewNodes, matchEnvironmentNode, type EnvironmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";

/** The nodes an act was on, in the view it was made in, by their attributes; nothing where one is not found there, or not one alone. */
export function environmentActTargetNodes(rules: EnvironmentNodeRules, before: EnvironmentView, targets: Readonly<Record<string, EnvironmentNodeAttributeMap>>): EnvironmentNode[] | undefined {
  const nodes = environmentViewNodes(before);
  const found: EnvironmentNode[] = [];
  for (const attributes of Object.values(targets)) {
    const match = matchEnvironmentNode(rules, { attributes }, nodes);
    if (match.status !== "matched") return undefined;
    found.push(match.node);
  }
  return found;
}
