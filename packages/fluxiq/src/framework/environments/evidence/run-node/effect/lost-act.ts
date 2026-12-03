import type { EnvironmentNode, EnvironmentNodeAttributeMap, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { AutomationStudioEffectCheckResult } from "../../../../../engine/automation/index.ts";
import { environmentViewNodes, matchEnvironmentNode, type EnvironmentNodeRules } from "../../../../../runtime/environment-nodes/index.ts";
import { environmentViewWithoutSelfChanges, type EnvironmentSelfChangeMask } from "./mask.ts";
import { environmentNodeReading } from "./reading.ts";
import { environmentViewsUnchanged } from "./unchanged.ts";

/**
 * What became of an act whose answer was lost, by the view it was made in and
 * the newest one:
 *
 * - `landed`: a node it was on is gone or reads differently, or a fact of the
 *   whole view changed; for an act that does not last, any change at all.
 * - `not_landed`: the client has settled since and nothing changed, for an act
 *   that does not last. For a lasting act that proves nothing: what it did may
 *   show nowhere.
 * - `unknown`: anything else, with no view since among it. A lasting act is
 *   then never made again.
 */
export function environmentLostActEffect(input: {
  rules: EnvironmentNodeRules;
  mask: EnvironmentSelfChangeMask;
  before: EnvironmentView;
  after: EnvironmentView | undefined;
  targets: Readonly<Record<string, EnvironmentNodeAttributeMap>>;
  lasting: boolean;
}): AutomationStudioEffectCheckResult {
  const { rules, mask } = input;
  if (input.after === undefined || input.after === input.before || !input.after.settled) return "unknown";
  const before = environmentViewWithoutSelfChanges(input.before, mask);
  const after = environmentViewWithoutSelfChanges(input.after, mask);
  if (JSON.stringify(before.context ?? {}) !== JSON.stringify(after.context ?? {})) return "landed";
  const found = environmentViewNodes(input.before);
  const unmasked = environmentViewNodes(input.after);
  const readBefore = byRef(before);
  const readAfter = byRef(after);
  const actedOn = new Set<string>();
  for (const attributes of Object.values(input.targets)) {
    const target = matchEnvironmentNode(rules, { attributes }, found);
    if (target.status !== "matched") return "unknown";
    const was = target.node;
    actedOn.add(was.ref);
    // Told by the client's own pointer first: what the act changed may be what the node is known by.
    const held = readAfter.get(was.ref);
    const again = held === undefined ? matchEnvironmentNode(rules, { attributes }, unmasked) : undefined;
    if (again?.status === "ambiguous") return "unknown";
    const now = held ?? (again?.status === "matched" ? readAfter.get(again.node.ref) : undefined);
    if (now === undefined || environmentNodeReading(rules, now) !== environmentNodeReading(rules, readBefore.get(was.ref) ?? was)) return "landed";
  }
  if (input.lasting) return "unknown";
  return environmentViewsUnchanged(rules, mask, input.before, input.after, actedOn) ? "not_landed" : "landed";
}

function byRef(view: EnvironmentView): Map<string, EnvironmentNode> {
  return new Map(environmentViewNodes(view).map((node) => [node.ref, node]));
}
