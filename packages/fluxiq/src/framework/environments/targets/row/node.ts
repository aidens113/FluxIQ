import type { EnvironmentNode, EnvironmentNodeAttributeMap } from "@fluxiq/contracts/environment-nodes";
import { environmentNodeIdentityRecord, type EnvironmentNodeIdentityRecord, type EnvironmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { environmentSavedNode } from "../saved-node.ts";

/**
 * A row's own node, as a row of a read carries it: the node's identity record,
 * under the one key that says a row gave it. A step that names its target
 * itself holds the bare record (`environmentSavedNode`), so a target a row gave
 * is never taken for one the step was saved on: nobody was asked about it when
 * the step was saved, and what it would do is judged as it is found.
 */
export type EnvironmentRowNode = { rowNode: EnvironmentNodeIdentityRecord };

/**
 * The row node of a node a client's answer holds, and the only place one is
 * written: never from model text. Every attribute is kept but those the node
 * marks secret; a `secret` that cannot be read hides them all, as a value that
 * is no attribute value is left out.
 */
export function environmentRowNode(rules: EnvironmentNodeRules, node: Pick<EnvironmentNode, "attributes" | "secret">): EnvironmentRowNode {
  const given: unknown = node.secret;
  const secret = given === undefined ? [] : typeof given === "string" ? [given] : Array.isArray(given) && given.every((name): name is string => typeof name === "string") ? given : undefined;
  const attributes: EnvironmentNodeAttributeMap = {};
  if (secret !== undefined) {
    for (const [name, value] of Object.entries(node.attributes)) {
      if (environmentSavedNode({ attributes: { [name]: value } }) !== undefined) attributes[name] = value;
    }
  }
  return { rowNode: environmentNodeIdentityRecord(rules, { ref: "", attributes, secret: secret ?? [] }) };
}
