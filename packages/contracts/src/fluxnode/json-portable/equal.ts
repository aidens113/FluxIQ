// Deep equality of two JSON values, as `enum` and `const` compare them: object key
// order does not matter, array order does, and 1 equals 1.0.

import type { JsonValue } from "../../core.ts";
import { findNonJsonPart } from "./find-non-json-part.ts";

/** True when `left` and `right` are the same JSON value. */
export function jsonEqual(left: JsonValue, right: JsonValue): boolean {
  if (findNonJsonPart(left) !== null || findNonJsonPart(right) !== null) return false;
  const pending: Array<[JsonValue, JsonValue]> = [[left, right]];
  while (pending.length) {
    const [a, b] = pending.pop()!;
    if (a === b) continue;
    if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
    if (Array.isArray(a) || Array.isArray(b)) {
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
      for (let index = a.length - 1; index >= 0; index -= 1) pending.push([a[index]!, b[index]!]);
      continue;
    }
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    for (const key of keys) {
      if (!Object.hasOwn(b, key)) return false;
      pending.push([a[key]!, b[key]!]);
    }
  }
  return true;
}
