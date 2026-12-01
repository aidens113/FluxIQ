import type { EnvironmentHeldValues } from "./held-values-type.ts";
import { environmentTextHoldsValue } from "./holds-text.ts";

/**
 * `environmentTextHoldsValue` over a whole JSON value: true when any string, any number or any key inside it holds a held
 * value. Each string, number and key is checked on its own.
 */
export function environmentValueHoldsValue(value: unknown, held: EnvironmentHeldValues): boolean {
  return holds(value, held, new WeakSet());
}

function holds(value: unknown, held: EnvironmentHeldValues, visited: WeakSet<object>): boolean {
  if (typeof value === "string") return environmentTextHoldsValue(value, held);
  if (typeof value === "number") return Number.isFinite(value) && environmentTextHoldsValue(String(value), held);
  if (typeof value !== "object" || value === null || visited.has(value)) return false;
  visited.add(value);
  if (Array.isArray(value)) return value.some((item) => holds(item, held, visited));
  return Object.entries(value).some(([key, item]) => environmentTextHoldsValue(key, held) || holds(item, held, visited));
}
