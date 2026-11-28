import { dataFieldPathSteps, type DataFieldPath } from "@fluxiq/contracts/fluxnode";
import type { JsonValue } from "../../../../../core/index.ts";

/** The value at `path` of `value`; null when any step of it is missing. */
export function readField(value: JsonValue, path: DataFieldPath): JsonValue {
  let current: JsonValue = value;
  for (const step of dataFieldPathSteps(path)) {
    if (Array.isArray(current)) {
      const item = typeof step === "number" ? Object.getOwnPropertyDescriptor(current, step) : undefined;
      if (!item || !("value" in item)) return null;
      current = item.value as JsonValue;
    } else if (typeof current === "object" && current !== null && Object.hasOwn(current, String(step))) {
      const item = Object.getOwnPropertyDescriptor(current, String(step));
      if (!item || !("value" in item)) return null;
      current = item.value as JsonValue;
    } else {
      return null;
    }
  }
  return current;
}
