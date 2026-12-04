import type { EnvironmentNode, EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentViewEntry } from "./entry.ts";
import { environmentNodeHasContent } from "./has-content.ts";
import type { EnvironmentNodeIdOfRef } from "./references/index.ts";
import { environmentNodeShape } from "./shape.ts";

/**
 * Entries for the nodes that have something to show. A node with nothing to
 * show is folded away: its children take its place. A node marked hidden is left
 * out with everything beneath it.
 */
export function buildEnvironmentViewEntries(nodes: readonly EnvironmentNode[], attributes: EnvironmentNodeAttributes, idOfRef: EnvironmentNodeIdOfRef): EnvironmentViewEntry[] {
  const out: Held = { children: [], parts: new Set() };
  // Each node still to read with what its entry goes into, the next one last: a list rather than calls inside calls, so depth never matters.
  const left: { node: EnvironmentNode; into: Held }[] = [];
  const add = (children: readonly EnvironmentNode[], into: Held): void => {
    for (let index = children.length - 1; index >= 0; index -= 1) left.push({ node: children[index]!, into });
  };
  add(nodes, out);
  for (let at = left.pop(); at !== undefined; at = left.pop()) {
    const { node, into } = at;
    if (node.hidden === true) continue;
    if (!environmentNodeHasContent(node, attributes, idOfRef)) {
      add(node.children ?? [], into);
      continue;
    }
    const entry = { node, children: [], shape: environmentNodeShape(node, attributes), parts: new Set<string>() };
    into.children.push(entry);
    into.parts.add(entry.shape);
    add(node.children ?? [], entry);
  }
  return out.children;
}

/** What is being filled: an entry, or the view itself. */
type Held = { children: EnvironmentViewEntry[]; parts: Set<string> };
