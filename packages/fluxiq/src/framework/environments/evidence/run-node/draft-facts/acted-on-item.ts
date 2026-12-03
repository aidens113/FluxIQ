import type { Environment, EnvironmentNode, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentShownWords } from "../../../targets/index.ts";
import { environmentLine } from "./line.ts";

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
  for (const node of nodes) {
    if (node.hidden === true) continue;
    if (node.ref === ref) return [node];
    const below = pathTo(node.children ?? [], ref);
    if (below !== undefined) return [node, ...below];
  }
  return undefined;
}

function holds(node: EnvironmentNode, like: (node: EnvironmentNode) => boolean): boolean {
  return (node.children ?? []).some((child) => child.hidden !== true && (like(child) || holds(child, like)));
}

/** What an item's nodes that offer no action say, the item's own first, each once. */
function said(environment: Environment, item: EnvironmentNode): string[] {
  const words = new Set<string>();
  const visit = (node: EnvironmentNode): void => {
    if (node.hidden === true) return;
    const label = (node.actions ?? []).length > 0 ? undefined : environmentLine.label(environment, node)?.replace(/\s+/gu, " ").trim();
    if (label) words.add(label);
    for (const child of node.children ?? []) visit(child);
  };
  visit(item);
  return [...words];
}

/** A node's kind as the model is shown it, with nothing secret read. */
function kindOf(environment: Environment, node: EnvironmentNode): string | undefined {
  const secret = new Set(node.secret ?? []);
  return environmentShownWords.kind(environment, Object.fromEntries(Object.entries(node.attributes).filter(([name]) => !secret.has(name))));
}
