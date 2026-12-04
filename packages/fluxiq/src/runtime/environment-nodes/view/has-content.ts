import type { EnvironmentNode, EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeIdOfRef } from "./references/index.ts";
import { writtenEnvironmentAttributes } from "./written-attributes.ts";

/** Whether a node has an action or a shown attribute that writes something: a `flag` that is false writes nothing, nor does a reference to a node the view does not have. */
export function environmentNodeHasContent(node: EnvironmentNode, attributes: EnvironmentNodeAttributes, idOfRef: EnvironmentNodeIdOfRef): boolean {
  return (node.actions ?? []).length > 0 || writtenEnvironmentAttributes(node, attributes, idOfRef).length > 0;
}
