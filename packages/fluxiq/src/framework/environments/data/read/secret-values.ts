/**
 * Every value of an attribute a node marks secret, wherever the node stands in
 * what a client answered. A `secret` that is neither a list nor one name marks
 * every attribute of its node.
 */
export function environmentSecretAttributeValues(answered: unknown): unknown[] {
  const found: unknown[] = [];
  const visited = new WeakSet<object>();
  const visit = (value: unknown): void => {
    if (typeof value !== "object" || value === null || visited.has(value)) return;
    visited.add(value);
    if (isRecord(value) && value.secret !== undefined && isRecord(value.attributes)) {
      const secret = value.secret;
      const marks = (name: string): boolean => (Array.isArray(secret) ? secret.includes(name) : typeof secret === "string" ? secret === name : true);
      for (const [name, attribute] of Object.entries(value.attributes)) if (marks(name)) found.push(attribute);
    }
    for (const inner of Array.isArray(value) ? value : Object.values(value)) visit(inner);
  };
  visit(answered);
  return found;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
