import { createHash } from "node:crypto";
import type { Environment, EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeIdentityValue, environmentNodeWeightedAttributes, environmentViewNodes } from "../../../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioLlmEvidenceToolExecutionResult } from "../../../../../runtime/llm/index.ts";
import { environmentMovedView } from "./moved.ts";
import { environmentLine } from "./line.ts";
import { environmentShownNodes } from "./shown-nodes.ts";

type Draft = NonNullable<AutomationStudioLlmEvidenceToolExecutionResult["draft"]>;

/** The most options a statement says stood chosen, which is the most Core reads. */
const MOST_CHOSEN = 16;

/**
 * Which nodes stand chosen, by the attributes the definition says so with
 * (`state: "chosen"`): what an act flipped on its own target, and what stood
 * chosen in the view it found, each under an opaque code for the node.
 */
export const environmentChosen = Object.freeze({
  /** The flip of the acted-on node, under the id the model named it by; nothing where it stayed, the view moved, or the node is not there after. */
  toggle(environment: Environment, views: { before: EnvironmentView; after: EnvironmentView }, target: EnvironmentNode | undefined, id: string | undefined): Draft["toggle"] {
    if (target === undefined || id === undefined || environmentMovedView(environment, views.before, views.after)) return undefined;
    const was = environmentViewNodes(views.before).find((node) => node.ref === target.ref);
    const now = environmentViewNodes(views.after).find((node) => node.ref === target.ref);
    if (was === undefined || now === undefined) return undefined;
    const on = standsChosen(environment, now);
    return standsChosen(environment, was) === on ? undefined : { key: id, to: on ? "on" : "off" };
  },
  /** The shown nodes that stood chosen in the view an act found. */
  standing(environment: Environment, before: EnvironmentView): Draft["chosen"] {
    const standing = environmentShownNodes(before).flatMap((node) => {
      const words = standsChosen(environment, node) ? environmentLine.label(environment, node) : undefined;
      return words === undefined ? [] : [{ key: keyOf(environment, node), words }];
    });
    return standing.length === 0 ? undefined : standing.slice(0, MOST_CHOSEN);
  }
});

function standsChosen(environment: Environment, node: EnvironmentNode): boolean {
  return Object.entries(environment.attributes).some(([name, declaration]) => declaration.state === "chosen" && environmentNodeIdentityValue(node, name) === true);
}

/** One code for a node however it stands now: what identifies it, which no state is part of. */
function keyOf(environment: Environment, node: EnvironmentNode): string {
  const names = new Set([...environment.identity.idFrom, ...environmentNodeWeightedAttributes(environment.attributes).filter(({ declaration }) => declaration.compare === "exact").map(({ name }) => name)]);
  const known = [...names].sort().map((name) => [name, environmentNodeIdentityValue(node, name) ?? null]);
  return `chosen:${createHash("sha256").update(JSON.stringify([environment.id, known])).digest("hex").slice(0, 16)}`;
}
