import { deepFold } from "@fluxiq/contracts/core";
import type { EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import { environmentMaskBesides, type EnvironmentSelfChangeMask } from "./mask.ts";
import { environmentNodeReading } from "./reading.ts";
import { environmentViewsDiffer } from "./views-differ.ts";

/** What the views show an act did. `unknown`: they read the same, and that proves nothing. */
export type EnvironmentActEffect = "changed" | "nothing" | "unknown";

type Rules = Pick<EnvironmentNodeRules, "attributes">;

/**
 * What two settled views show of an act on the nodes with these refs. The views
 * differ: `changed`, the acted-on node and what is inside it counting whole,
 * whatever of it also changes by itself. They differ only where the environment
 * also changes things by itself: `unknown`, since the act may be what changed
 * there this time. They read the same: `nothing`, unless the act could have shown
 * only where the environment changes things by itself, which is `unknown`: on the
 * acted-on node or inside it, or where no other place of the view stays as it is
 * until something is done.
 */
export function environmentViewsEffect(rules: Rules, mask: EnvironmentSelfChangeMask, before: EnvironmentView, after: EnvironmentView, actedOn: ReadonlySet<string>): EnvironmentActEffect {
  const differ = environmentViewsDiffer(rules, mask, before, after, actedOn);
  if (differ !== "same") return differ === "changed" ? "changed" : "unknown";
  return tellsNothingHappened(rules, mask, before, actedOn) ? "nothing" : "unknown";
}

/** Whether a view that reads the same after an act shows that it did nothing. */
function tellsNothingHappened(rules: Rules, mask: EnvironmentSelfChangeMask, view: EnvironmentView, actedOn: ReadonlySet<string>): boolean {
  const held = environmentMaskBesides(mask, view, actedOn);
  let changesByItself = Object.keys(view.context ?? {}).some((name) => mask.context.has(name));
  let stays = Object.keys(view.context ?? {}).some((name) => !mask.context.has(name));
  let ownChanges = false;
  type Placed = { node: EnvironmentNode; place: "elsewhere" | "acted_on" | "hidden" };
  for (const top of view.nodes) {
    // Whether a node acted on is this one or below it.
    deepFold<Placed, boolean>({ node: top, place: "elsewhere" }, ({ node, place }) => {
      const acted = actedOn.has(node.ref);
      const here = acted ? "acted_on" : place;
      const moves = changesItself(rules, mask, node);
      if (moves) changesByItself = true;
      if (moves && here === "acted_on") ownChanges = true;
      const below = here === "elsewhere" && held.children.has(node.ref) ? "hidden" : here;
      return {
        inner: (node.children ?? []).map((child) => ({ node: child, place: below })),
        close: (holds) => {
          const held = holds.includes(true);
          if (here === "elsewhere" && !held && !moves && says(rules, node)) stays = true;
          return acted || held;
        }
      };
    });
  }
  return !ownChanges && (!changesByItself || stays);
}

/** Whether what a view says of the node was seen changing with nothing done. */
function changesItself(rules: Rules, mask: EnvironmentSelfChangeMask, node: EnvironmentNode): boolean {
  return mask.children.has(node.ref) || [...(mask.attributes.get(node.ref) ?? [])].some((name) => environmentNodeReading.counts(rules, name, node.attributes[name]));
}

/** Whether a view says anything of the node at all, beyond that it is there. */
function says(rules: Rules, node: EnvironmentNode): boolean {
  return (node.actions ?? []).length > 0 || Object.entries(node.attributes).some(([name, value]) => environmentNodeReading.counts(rules, name, value));
}
