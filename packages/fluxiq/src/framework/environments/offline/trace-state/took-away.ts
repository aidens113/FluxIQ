import { environmentNodeRead } from "./node-read.ts";
import type { EnvironmentSight, EnvironmentSightTarget } from "./sight.ts";

/**
 * Whether an act took away what it acted on and left the rest as it was: the view after it holds
 * only nodes the view before it held, with the same attributes, and not its target. A notice
 * dismissed, or a row removed: either may not be there the next time. It is a question for the
 * next live attempt, and changes nothing about the recorded answer.
 */
export function environmentTookAwayItsTarget(before: EnvironmentSight, after: EnvironmentSight, targets: readonly EnvironmentSightTarget[]): boolean {
  // A view that holds as many nodes as the one before it left none out.
  if (after.nodes.length >= before.nodes.length) return false;
  const left = new Map<string, number>();
  for (const read of before.reads) left.set(read, (left.get(read) ?? 0) + 1);
  for (const read of after.reads) {
    const count = left.get(read) ?? 0;
    if (count === 0) return false;
    left.set(read, count - 1);
  }
  return targets.length > 0 && targets.every(({ node }) => node !== undefined && (left.get(environmentNodeRead(node)) ?? 0) > 0);
}
