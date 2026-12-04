import { jsonText } from "@fluxiq/contracts/core";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentViewNodes, type EnvironmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import { environmentMaskBesides, environmentViewWithoutSelfChanges, type EnvironmentSelfChangeMask } from "./mask.ts";
import { environmentNodeReading } from "./reading.ts";

type Rules = Pick<EnvironmentNodeRules, "attributes">;

/**
 * Whether two settled views say the same: the same nodes in the same tree, each
 * reading the same, and the same facts of the whole view, apart from what the
 * environment changes by itself (`environmentMaskBesides`) and from where things
 * are drawn. `apartFrom` `acted_on_states` also leaves out the declared states
 * of the nodes acted on, and nothing else of them.
 */
export function environmentViewsUnchanged(rules: Rules, mask: EnvironmentSelfChangeMask, before: EnvironmentView, after: EnvironmentView, actedOn: ReadonlySet<string>, apartFrom?: "acted_on_states"): boolean {
  const held = environmentMaskBesides(mask, before, actedOn);
  const stateless = apartFrom === undefined ? new Set<string>() : actedOn;
  return reading(rules, environmentViewWithoutSelfChanges(before, held), stateless) === reading(rules, environmentViewWithoutSelfChanges(after, held), stateless);
}

/** Every node in view order with how many children it has, which is the whole tree in one list. */
function reading(rules: Rules, view: EnvironmentView, stateless: ReadonlySet<string>): string {
  const nodes = [...environmentViewNodes(view)].map((node) => [node.ref, environmentNodeReading.of(rules, stateless.has(node.ref) ? withoutStates(rules, node) : node), node.children?.length ?? 0]);
  return jsonText([Object.entries(view.context ?? {}), nodes]);
}

function withoutStates(rules: Rules, node: EnvironmentNode): EnvironmentNode {
  return { ...node, attributes: Object.fromEntries(Object.entries(node.attributes).filter(([name]) => !Object.hasOwn(rules.attributes, name) || rules.attributes[name]!.state === undefined)) };
}
