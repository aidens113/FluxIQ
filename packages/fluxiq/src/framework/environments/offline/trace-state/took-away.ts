import type { EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import { environmentCanonicalText } from "./canonical.ts";
import type { EnvironmentSight, EnvironmentSightTarget } from "./sight.ts";

/**
 * Whether an act took away what it acted on and left the rest as it was: the view after it holds
 * only nodes the view before it held, with the same attributes, and not its target. A notice
 * dismissed, or a row removed: either may not be there the next time. It is a question for the
 * next live attempt, and changes nothing about the recorded answer.
 */
export function environmentTookAwayItsTarget(before: EnvironmentSight, after: EnvironmentSight, targets: readonly EnvironmentSightTarget[]): boolean {
  const left = new Map<string, number>();
  for (const node of before.nodes) left.set(read(node), (left.get(read(node)) ?? 0) + 1);
  for (const node of after.nodes) {
    const count = left.get(read(node)) ?? 0;
    if (count === 0) return false;
    left.set(read(node), count - 1);
  }
  return targets.length > 0 && targets.every(({ node }) => node !== undefined && (left.get(read(node)) ?? 0) > 0);
}

/** A node by its own attributes, apart from the client's ref and from what is beneath it. */
function read(node: EnvironmentNode): string {
  return environmentCanonicalText(node.attributes);
}
