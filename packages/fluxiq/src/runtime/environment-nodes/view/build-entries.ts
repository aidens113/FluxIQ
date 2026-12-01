import type { EnvironmentNode, EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentViewEntry } from "./entry.ts";
import { environmentNodeHasContent } from "./has-content.ts";
import { shownEnvironmentAttributes } from "./shown-attributes.ts";

/** Entries for the nodes that have something to show. A node with nothing to show is folded away: its children take its place. */
export function buildEnvironmentViewEntries(nodes: readonly EnvironmentNode[], attributes: EnvironmentNodeAttributes): EnvironmentViewEntry[] {
  const out: EnvironmentViewEntry[] = [];
  for (const node of nodes) {
    const children = buildEnvironmentViewEntries(node.children ?? [], attributes);
    if (!environmentNodeHasContent(node, attributes)) {
      out.push(...children);
      continue;
    }
    const names = shownEnvironmentAttributes(node, attributes).map((a) => a.name).join(",");
    out.push({ node, children, shape: `${names}|${(node.actions ?? []).join(",")}(${children.map((c) => c.shape).join(",")})` });
  }
  return out;
}
