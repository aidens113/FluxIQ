import { isEnvironmentNodeReference, type EnvironmentNode, type EnvironmentNodeAttributes } from "@fluxiq/contracts/environment-nodes";
import { formatEnvironmentAttributeValue } from "./format-attribute-value.ts";
import { environmentReferencedNodeIds, type EnvironmentNodeIdOfRef } from "./references/index.ts";
import { screenedEnvironmentViewValue } from "./screen/index.ts";
import { shownEnvironmentAttributes } from "./shown-attributes.ts";

/**
 * A node's shown attributes as its line writes them, in the table's declared
 * order. Each value is screened first (`screenedEnvironmentViewValue`), then
 * written by its `modelFormat`: `name=value` (`named`, the default), the value
 * alone (`value`, `quoted`), or, for `flag`, the bare name when the value is true
 * and nothing at all when it is false. A `flag` attribute whose value is not true
 * or false is written as `named` writes it, so no value is lost to a format that
 * does not fit it.
 *
 * `node` writes the attribute's name and the id of each node its refs name
 * (`covered-by [n4f2]`), never a ref: one that names no node of the view writes
 * nothing, whatever its value.
 */
export function writtenEnvironmentAttributes(node: EnvironmentNode, attributes: EnvironmentNodeAttributes, idOfRef: EnvironmentNodeIdOfRef): string[] {
  const out: string[] = [];
  for (const { name, value } of shownEnvironmentAttributes(node, attributes)) {
    if (isEnvironmentNodeReference(attributes[name])) {
      const ids = environmentReferencedNodeIds(value, idOfRef);
      if (ids.length > 0) out.push([name, ...ids.map((id) => `[${id}]`)].join(" "));
      continue;
    }
    const format = attributes[name]?.modelFormat ?? "named";
    if (format === "flag" && typeof value === "boolean") {
      if (value) out.push(name);
      continue;
    }
    const text = formatEnvironmentAttributeValue(screenedEnvironmentViewValue(value), format);
    out.push(format === "named" || format === "flag" ? `${name}=${text}` : text);
  }
  return out;
}
