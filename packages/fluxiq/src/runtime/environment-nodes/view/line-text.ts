import type { EnvironmentNode, EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { formatEnvironmentAttributeValue } from "./format-attribute-value.ts";
import { shownEnvironmentAttributes } from "./shown-attributes.ts";

/**
 * One node's line: `[id] attribute attribute · action, action`. Each shown attribute is written by its `modelFormat`
 * (`name="value"`, the value alone, or `"value"`); the actions follow ` · `. Undeclared and secret attributes and refs never appear.
 */
export function environmentViewLineText(id: string, node: EnvironmentNode, attributes: EnvironmentNodeAttributes, depth: number): string {
  const parts = shownEnvironmentAttributes(node, attributes).map(({ name, value }) => {
    const format = attributes[name]?.modelFormat ?? "named";
    const text = formatEnvironmentAttributeValue(value, format);
    return format === "named" ? `${name}=${text}` : text;
  });
  const actions = node.actions ?? [];
  const head = [`[${id}]`, ...parts].join(" ");
  return `${"  ".repeat(depth)}${actions.length > 0 ? `${head} · ${actions.join(", ")}` : head}`;
}
