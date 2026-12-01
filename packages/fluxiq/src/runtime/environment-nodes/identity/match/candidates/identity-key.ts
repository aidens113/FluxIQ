import type { PreparedEnvironmentNodeAttribute } from "../../../../target-matching/attribute-comparison/index.ts";
import type { PreparedEnvironmentNodeIdentity } from "../../score/index.ts";

/**
 * A text that two prepared identities share exactly when every weighted
 * attribute reads the same, so that they score the same against any saved
 * identity: each attribute's name, comparison kind and the value its
 * comparison reads.
 */
export function preparedIdentityKey(identity: PreparedEnvironmentNodeIdentity): string {
  const parts: unknown[] = [];
  for (const [name, value] of [...identity].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))) parts.push(name, value.compare, comparedOf(value));
  return JSON.stringify(parts);
}

function comparedOf(value: PreparedEnvironmentNodeAttribute): unknown {
  switch (value.compare) {
    case "exact":
    case "loose":
    case "text":
      return value.normalized;
    case "path":
      return value.trimmed;
    case "set":
      return [...value.items].sort();
    case "pairs":
      return [...value.held].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    case "bounds":
      return [value.bounds.x, value.bounds.y, value.bounds.width, value.bounds.height];
  }
}
