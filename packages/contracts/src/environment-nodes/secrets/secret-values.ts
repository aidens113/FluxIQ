import { environmentNodeSecretNames } from "./node-secret-names.ts";
import { isEnvironmentPlainRecord } from "./plain-record.ts";

/**
 * Every value of an attribute a node marks secret, wherever the node stands in
 * `value`: exactly what `withoutEnvironmentSecretValues` drops from it, found
 * before it is dropped, so a client's own words can be screened for them. Lists
 * and plain objects are read, as the drop reads them, and an object met twice is
 * read once.
 */
export function environmentSecretValues(value: unknown): unknown[] {
  const found: unknown[] = [];
  const visited = new WeakSet<object>();
  // What is left to read, the next one last: a list rather than calls inside calls, so depth never matters.
  const left: unknown[] = [value];
  while (left.length > 0) {
    const item = left.pop();
    if (typeof item !== "object" || item === null || visited.has(item)) continue;
    visited.add(item);
    if (Array.isArray(item)) {
      for (let at = item.length - 1; at >= 0; at -= 1) left.push(item[at]);
      continue;
    }
    if (!isEnvironmentPlainRecord(item)) continue;
    const secret = environmentNodeSecretNames(item);
    if (secret !== undefined) for (const [name, attribute] of Object.entries(item.attributes as Record<string, unknown>)) if (secret(name)) found.push(attribute);
    const inner = Object.values(item);
    for (let at = inner.length - 1; at >= 0; at -= 1) left.push(inner[at]);
  }
  return found;
}
