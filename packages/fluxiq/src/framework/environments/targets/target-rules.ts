import type { EnvironmentAction, EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";

/** Each action's own rules, by the attributes they come from, so their weights are read once. */
const made = new WeakMap<EnvironmentNodeAttributes, WeakMap<EnvironmentAction, EnvironmentNodeRules>>();

/**
 * The rules a saved target of an action is found again by. What the action
 * reads of it (`EnvironmentAction.reads`) is the answer, and reads otherwise the
 * next time, so it neither finds nor rules out a node: it weighs nothing and
 * makes no part of its id. Any other action's target is found by the
 * environment's own rules, where a state already weighs nothing (a definition
 * that gives one a weight is refused).
 */
export function environmentTargetRules(rules: EnvironmentNodeRules, action: EnvironmentAction): EnvironmentNodeRules {
  const reads = action.reads ?? [];
  if (reads.length === 0) return rules;
  const byAction = made.get(rules.attributes) ?? new WeakMap<EnvironmentAction, EnvironmentNodeRules>();
  made.set(rules.attributes, byAction);
  let own = byAction.get(action);
  if (own === undefined) {
    const attributes = Object.fromEntries(Object.entries(rules.attributes).filter(([name]) => !reads.includes(name)));
    own = { ...rules, attributes, identity: { ...rules.identity, idFrom: rules.identity.idFrom.filter((name) => !reads.includes(name)) } };
    byAction.set(action, own);
  }
  return own;
}
