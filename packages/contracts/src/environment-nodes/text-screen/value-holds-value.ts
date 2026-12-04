import type { EnvironmentHeldValues } from "./held-values-type.ts";
import { environmentTextHoldsValue } from "./holds-text.ts";

/**
 * `environmentTextHoldsValue` over a whole JSON value: true when any string, any number or any key inside it holds a held
 * value. Each string, number and key is checked on its own.
 */
export function environmentValueHoldsValue(value: unknown, held: EnvironmentHeldValues): boolean {
  const visited = new WeakSet<object>();
  // What is left to read, in any order: one held value anywhere is enough.
  const left: unknown[] = [value];
  while (left.length > 0) {
    const item = left.pop();
    if (typeof item === "string") {
      if (environmentTextHoldsValue(item, held)) return true;
    } else if (typeof item === "number") {
      if (Number.isFinite(item) && environmentTextHoldsValue(String(item), held)) return true;
    } else if (typeof item === "object" && item !== null && !visited.has(item)) {
      visited.add(item);
      if (Array.isArray(item)) for (const inner of item) left.push(inner);
      else {
        for (const [key, inner] of Object.entries(item)) {
          if (environmentTextHoldsValue(key, held)) return true;
          left.push(inner);
        }
      }
    }
  }
  return false;
}
