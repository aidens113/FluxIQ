/**
 * Serializes JSON iteratively. Object key order is preserved unless sorting is
 * requested. Undefined object members may be omitted for typed wire envelopes;
 * every other non-JSON value, accessor, sparse array and cycle is refused.
 */
export function serializeJson(value: unknown, options: { sortKeys?: boolean; omitUndefinedProperties?: boolean } = {}): string {
  type Visit = { value: unknown } | { text: string } | { exit: object };
  const output: string[] = [];
  const ancestors = new Set<object>();
  const pending: Visit[] = [{ value }];
  const refuse = (): never => {
    throw new TypeError("Cannot serialize a value that is not JSON.");
  };
  while (pending.length) {
    const item = pending.pop()!;
    if ("text" in item) {
      output.push(item.text);
      continue;
    }
    if ("exit" in item) {
      ancestors.delete(item.exit);
      continue;
    }
    const current = item.value;
    if (current === null || typeof current === "string" || typeof current === "boolean" || (typeof current === "number" && Number.isFinite(current))) {
      output.push(JSON.stringify(current));
      continue;
    }
    if (typeof current !== "object" || ancestors.has(current)) return refuse();
    const array = Array.isArray(current);
    const prototype = Object.getPrototypeOf(current);
    if (!array && prototype !== Object.prototype && prototype !== null) return refuse();
    const keys: Array<string | number> = array ? Array.from({ length: current.length }, (_, index) => index) : Object.keys(current);
    if (!array && options.sortKeys) keys.sort();
    const members: Array<{ key: string | number; value: unknown }> = [];
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(current, key);
      if (!descriptor || !("value" in descriptor)) return refuse();
      if (!array && descriptor.value === undefined && options.omitUndefinedProperties) continue;
      members.push({ key, value: descriptor.value });
    }
    ancestors.add(current);
    output.push(array ? "[" : "{");
    pending.push({ exit: current });
    pending.push({ text: array ? "]" : "}" });
    for (let index = members.length - 1; index >= 0; index -= 1) {
      const member = members[index]!;
      pending.push({ value: member.value });
      if (!array) pending.push({ text: `${JSON.stringify(member.key)}:` });
      if (index > 0) pending.push({ text: "," });
    }
  }
  return output.join("");
}
