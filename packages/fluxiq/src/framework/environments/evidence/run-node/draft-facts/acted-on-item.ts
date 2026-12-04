import type { Environment, EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentShownWords } from "../../../targets/index.ts";
import { environmentLine } from "./line.ts";
import { environmentShownNodes } from "./shown-nodes.ts";

/**
 * Which item of a list an act was on, in the words Core reads a row by
 * (`evidence.actedOnItem`): `item 2/5 (its words)`, from the view the act found.
 * An item is the nearest node around the target that stands beside others of its
 * kind, one of which at least holds a node of the target's kind offering the
 * same action. Its words are what its nodes that offer no action say, so a name
 * every row's control shares is not among them. Nothing where the target is in no
 * such item, or the item says nothing.
 */
export function environmentActedOnItem(environment: Environment, view: EnvironmentView, target: EnvironmentNode | undefined, actionName: string): string | undefined {
  const path = target === undefined ? undefined : pathTo(view.nodes, target.ref);
  if (target === undefined || path === undefined) return undefined;
  const like = (node: EnvironmentNode): boolean => (node.actions ?? []).includes(actionName) && kindOf(environment, node) === kindOf(environment, target);
  for (let at = path.length - 2; at >= 0; at -= 1) {
    const item = path[at]!;
    const kind = kindOf(environment, item);
    const beside = (at === 0 ? view.nodes : path[at - 1]!.children ?? []).filter((node) => node.hidden !== true && kindOf(environment, node) === kind);
    if (kind === undefined || !beside.some((node) => node !== item && holds(node, like))) continue;
    const words = said(environment, item);
    return words.length === 0 ? undefined : `item ${beside.indexOf(item) + 1}/${beside.length} (${words.join(", ")})`;
  }
  return undefined;
}

/** The nodes from the top of the view down to the one under `ref`, both included, with nothing hidden among them. */
function pathTo(nodes: readonly EnvironmentNode[], ref: string): EnvironmentNode[] | undefined {
  type Step = { node: EnvironmentNode; within: Step | undefined };
  const left: Step[] = [...nodes].reverse().map((node) => ({ node, within: undefined }));
  for (let step = left.pop(); step !== undefined; step = left.pop()) {
    if (step.node.hidden === true) continue;
    if (step.node.ref === ref) {
      const path: EnvironmentNode[] = [];
      for (let at: Step | undefined = step; at !== undefined; at = at.within) path.push(at.node);
      return path.reverse();
    }
    const children = step.node.children ?? [];
    for (let at = children.length - 1; at >= 0; at -= 1) left.push({ node: children[at]!, within: step });
  }
  return undefined;
}

/** Whether one of the nodes inside this one is alike, with nothing hidden on the way to it. */
function holds(node: EnvironmentNode, like: (node: EnvironmentNode) => boolean): boolean {
  const left = [...(node.children ?? [])].reverse();
  for (let at = left.pop(); at !== undefined; at = left.pop()) {
    if (at.hidden === true) continue;
    if (like(at)) return true;
    const children = at.children ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) left.push(children[index]!);
  }
  return false;
}

/** What an item's nodes that offer no action say, the item's own first, each once. */
function said(environment: Environment, item: EnvironmentNode): string[] {
  const words = new Set<string>();
  for (const node of environmentShownNodes({ settled: true, nodes: [item] })) {
    const label = (node.actions ?? []).length > 0 ? undefined : environmentLine.label(environment, node)?.replace(/\s+/gu, " ").trim();
    if (label) words.add(label);
  }
  return [...words];
}

/** A node's kind as the model is shown it, with nothing secret read. */
function kindOf(environment: Environment, node: EnvironmentNode): string | undefined {
  const secret = new Set(node.secret ?? []);
  return environmentShownWords.kind(environment, Object.fromEntries(Object.entries(node.attributes).filter(([name]) => !secret.has(name))));
}
