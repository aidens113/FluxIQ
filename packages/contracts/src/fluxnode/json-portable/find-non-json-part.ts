// The first part of an untrusted value that is not JSON. Dependency-free so portable boundaries can use it.

import { isPlainObject } from "./is-plain-object.ts";

/**
 * The JSON Pointer steps to the first part of `value` that is not JSON, or null when
 * all of it is. Traversal is iterative; valid source depth is not limited.
 */
export function findNonJsonPart(value: unknown): Array<string | number> | null {
  type Path = { key: string | number; parent: Path | undefined };
  type Visit = { value: unknown; path: Path | undefined } | { exit: object };
  const pathOf = (path: Path | undefined): Array<string | number> => {
    const keys: Array<string | number> = [];
    for (let at = path; at; at = at.parent) keys.push(at.key);
    return keys.reverse();
  };
  const ancestors = new Set<object>();
  const pending: Visit[] = [{ value, path: undefined }];
  while (pending.length) {
    const item = pending.pop()!;
    if ("exit" in item) {
      ancestors.delete(item.exit);
      continue;
    }
    const current = item.value;
    if (current === null || typeof current === "string" || typeof current === "boolean") continue;
    if (typeof current === "number" && Number.isFinite(current)) continue;
    if (typeof current !== "object" || ancestors.has(current) || (!Array.isArray(current) && !isPlainObject(current))) return pathOf(item.path);
    ancestors.add(current);
    pending.push({ exit: current });
    const keys: Array<string | number> = Array.isArray(current) ? Array.from({ length: current.length }, (_, index) => index) : Object.keys(current);
    for (let index = keys.length - 1; index >= 0; index -= 1) {
      const key = keys[index]!;
      const path = { key, parent: item.path };
      const descriptor = Object.getOwnPropertyDescriptor(current, key);
      if (!descriptor || !("value" in descriptor)) pending.push({ value: undefined, path });
      else pending.push({ value: descriptor.value, path });
    }
  }
  return null;
}
