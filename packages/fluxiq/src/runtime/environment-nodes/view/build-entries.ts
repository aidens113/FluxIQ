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
  const out: EnvironmentViewEntry[] = [];
  for (const node of nodes) {
    if (node.hidden === true) continue;
    const children = buildEnvironmentViewEntries(node.children ?? [], attributes, idOfRef);
    if (!environmentNodeHasContent(node, attributes, idOfRef)) {
      out.push(...children);
      continue;
    }
    out.push({ node, children, shape: environmentNodeShape(node, attributes), parts: new Set(children.map((child) => child.shape)) });
  }
  return out;
}
