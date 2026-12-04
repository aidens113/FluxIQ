/**
 * Every value of an attribute a node marks secret, wherever the node stands in
 * what a client answered. A `secret` that is neither a list nor one name marks
 * every attribute of its node.
 */
export function environmentSecretAttributeValues(answered: unknown): unknown[] {
  const found: unknown[] = [];
  const visited = new WeakSet<object>();
  // What is left to read, the next one last: a list rather than calls inside calls, so depth never matters.
  const left: unknown[] = [answered];
  while (left.length > 0) {
    const value = left.pop();
    if (typeof value !== "object" || value === null || visited.has(value)) continue;
    visited.add(value);
    if (isRecord(value) && value.secret !== undefined && isRecord(value.attributes)) {
      const secret = Array.isArray(value.secret) ? new Set<unknown>(value.secret) : value.secret;
      const marks = (name: string): boolean => (secret instanceof Set ? secret.has(name) : typeof secret === "string" ? secret === name : true);
      for (const [name, attribute] of Object.entries(value.attributes)) if (marks(name)) found.push(attribute);
    }
    const inner: unknown[] = Array.isArray(value) ? value : Object.values(value);
    for (let at = inner.length - 1; at >= 0; at -= 1) left.push(inner[at]);
  }
  return found;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
