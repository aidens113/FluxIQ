import type { JsonValue } from "../../../core/index.ts";

/**
 * Whether `value` is plain JSON, so what is stored is exactly what is read
 * back: no NaN or Infinity, no cycle, no class instance (a `Date` would come
 * back a string), no hole or `undefined` (written back as `null` or dropped).
 *
 * Walked with a stack of its own rather than by recursion, so a value is never
 * refused for how deeply it nests: there is no depth bound to pass (t1124).
 * A value the platform itself cannot serialize fails where it is written, as
 * a storage error the caller sees.
 */
export function isAutomationStudioDomainBuildStateJson(value: unknown): value is JsonValue {
  // Each object or array on the path from the root to the item being read, so a cycle is told from a value merely reached twice.
  const path = new Set<object>();
  const pending: Array<{ value: unknown } | { leave: object }> = [{ value }];
  while (pending.length > 0) {
    const next = pending.pop()!;
    if ("leave" in next) {
      path.delete(next.leave);
      continue;
    }
    const item = next.value;
    if (item === null || typeof item === "string" || typeof item === "boolean") continue;
    if (typeof item === "number") {
      if (!Number.isFinite(item)) return false;
      continue;
    }
    if (typeof item !== "object" || path.has(item)) return false;
    const prototype = Object.getPrototypeOf(item) as unknown;
    if (!Array.isArray(item) && prototype !== Object.prototype && prototype !== null) return false;
    path.add(item);
    pending.push({ leave: item });
    // `Array.from` reads a hole as undefined, which is refused rather than written back as null.
    const members: unknown[] = Array.isArray(item) ? Array.from(item) : Object.values(item as Record<string, unknown>);
    for (const member of members) pending.push({ value: member });
  }
  return true;
}
