import { isEnvironmentNodeReference, type EnvironmentNode, type EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { shownEnvironmentAttributes } from "../shown-attributes.ts";
import type { EnvironmentNodeIdOfRef } from "./ids-by-ref.ts";
import { environmentReferencedNodeIds } from "./referenced-ids.ts";

/** The other nodes a node's line names, by attribute: each shown attribute in the `node` format with the ids it names. One that names none is left out. */
export function shownEnvironmentNodeReferences(node: EnvironmentNode, attributes: EnvironmentNodeAttributes, idOfRef: EnvironmentNodeIdOfRef): Record<string, readonly string[]> {
  const out: Record<string, readonly string[]> = {};
  for (const { name, value } of shownEnvironmentAttributes(node, attributes)) {
    if (!isEnvironmentNodeReference(attributes[name])) continue;
    const ids = environmentReferencedNodeIds(value, idOfRef);
    if (ids.length > 0) out[name] = ids;
  }
  return out;
}
