import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import { environmentMaskBesides, environmentViewWithoutSelfChanges, type EnvironmentSelfChangeMask } from "./mask.ts";
import { environmentNodeReading } from "./reading.ts";

/**
 * Whether two settled views say the same: the same nodes in the same tree, each
 * reading the same, and the same facts of the whole view, apart from what the
 * environment changes by itself (`environmentMaskBesides`) and from where things are drawn.
 */
export function environmentViewsUnchanged(rules: Pick<EnvironmentNodeRules, "attributes">, mask: EnvironmentSelfChangeMask, before: EnvironmentView, after: EnvironmentView, actedOn: ReadonlySet<string>): boolean {
  const held = environmentMaskBesides(mask, before, actedOn);
  return reading(rules, environmentViewWithoutSelfChanges(before, held)) === reading(rules, environmentViewWithoutSelfChanges(after, held));
}

function reading(rules: Pick<EnvironmentNodeRules, "attributes">, view: EnvironmentView): string {
  const read = (node: EnvironmentNode): unknown[] => [node.ref, environmentNodeReading(rules, node), (node.children ?? []).map(read)];
  return JSON.stringify([Object.entries(view.context ?? {}), view.nodes.map(read)]);
}
