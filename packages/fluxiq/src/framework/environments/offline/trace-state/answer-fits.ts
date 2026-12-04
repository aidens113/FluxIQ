import type { EnvironmentNode } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeIdentityRecord, environmentNodeWeightedAttributes, type EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentCanonicalText } from "./canonical.ts";
import type { EnvironmentSentCall } from "./sent-call.ts";
import type { EnvironmentSight } from "./sight.ts";

/** One side of the question: a call, and the view it was sent on. */
export type EnvironmentCallOnView = { sent: EnvironmentSentCall; sight: EnvironmentSight | null };

/**
 * Whether a recorded act's answer stands for a command that is the same act: same action, same
 * targets by identity, same values (the domain's `sameCall`). What the target was like, and what
 * the rest of the view held, can still make it another thing to do:
 *
 * - **An act that did not land** (refused, or changed nothing) says so of the view it was sent on.
 *   On any other view it might land (the form is filled in by now), so it stands only on the very
 *   same view.
 * - **An act that landed** stands where its targets were as they are now in everything identity
 *   does not weigh: a value, a state, which actions they offer. A switch that was off is another
 *   act on one that is on. What identity weighs may differ, as it does on a node that moved.
 * - Where what the client showed is not known on both sides, only an act that landed stands, as
 *   the keys alone say.
 *
 * A false refusal costs a gap, never a false answer.
 */
export function environmentActAnswerFits(rules: EnvironmentNodeRules, landed: boolean, command: EnvironmentCallOnView, recorded: EnvironmentCallOnView): boolean {
  if (command.sight === null || recorded.sight === null) return landed;
  if (command.sight.digest === recorded.sight.digest) return true;
  if (!landed) return false;
  return command.sent.targets.every((target) => {
    const other = recorded.sent.targets.find((each) => each.path === target.path);
    return target.node !== undefined && other?.node !== undefined && state(rules, target.node) === state(rules, other.node);
  });
}

/** What a node is like apart from what identity weighs and the client's own ref. */
function state(rules: EnvironmentNodeRules, node: EnvironmentNode): string {
  const weighed = new Set(environmentNodeWeightedAttributes(rules.attributes).map(({ name }) => name));
  const { attributes } = environmentNodeIdentityRecord(rules, node);
  return environmentCanonicalText({
    attributes: Object.fromEntries(Object.entries(attributes).filter(([name]) => !weighed.has(name))),
    secret: [...(node.secret ?? [])].sort(),
    actions: [...(node.actions ?? [])].sort(),
    hidden: node.hidden === true
  });
}
