import type { EnvironmentNode, EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { shownEnvironmentAttributes } from "./shown-attributes.ts";

/** Whether a node has a shown attribute or an action to show. */
export function environmentNodeHasContent(node: EnvironmentNode, attributes: EnvironmentNodeAttributes): boolean {
  return (node.actions ?? []).length > 0 || shownEnvironmentAttributes(node, attributes).length > 0;
}
