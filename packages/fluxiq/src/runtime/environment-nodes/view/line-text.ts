import type { EnvironmentNode, EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { environmentViewLineStart } from "./start-of-line.ts";
import type { EnvironmentNodeIdOfRef } from "./references/index.ts";
import { writtenEnvironmentAttributes } from "./written-attributes.ts";

/**
 * One node's line: `[id] attribute attribute · action, action`. Each shown
 * attribute is written by its `modelFormat`
 * (`writtenEnvironmentAttributes`); the actions follow ` · `. Undeclared and
 * secret attributes and refs never appear.
 */
export function environmentViewLineText(id: string, node: EnvironmentNode, attributes: EnvironmentNodeAttributes, idOfRef: EnvironmentNodeIdOfRef, depth: number): string {
  const actions = node.actions ?? [];
  const head = [environmentViewLineStart(id, depth), ...writtenEnvironmentAttributes(node, attributes, idOfRef)].join(" ");
  return actions.length > 0 ? `${head} · ${actions.join(", ")}` : head;
}
