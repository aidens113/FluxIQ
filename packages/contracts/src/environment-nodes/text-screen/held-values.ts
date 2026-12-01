import type { EnvironmentHeldValues } from "./held-values-type.ts";
import { numberKey } from "./number-token-keys.ts";
import { environmentTextTokens } from "./split-tokens.ts";
import type { EnvironmentTextToken } from "./token-type.ts";

/**
 * Flattens attribute values into what text is compared against. Every string becomes its whole tokens (one value may be
 * several words), every finite number one number, and a list, a map's values or a box's numbers are walked to those. A
 * flag says one bit and is left out, as is a value with no token in it (empty, blank or punctuation only): such a value
 * is never held. A map's keys are not values and are left out.
 */
export function environmentHeldValues(values: readonly unknown[]): EnvironmentHeldValues {
  const byFirstKey = new Map<string, (readonly EnvironmentTextToken[])[]>();
  const hold = (tokens: readonly EnvironmentTextToken[]): void => {
    if (tokens.length === 0 || tokens[0]!.length === 0) return;
    for (const key of tokens[0]!) {
      const filed = byFirstKey.get(key);
      if (filed === undefined) byFirstKey.set(key, [tokens]);
      else filed.push(tokens);
    }
  };
  const visited = new WeakSet<object>();
  const visit = (value: unknown): void => {
    if (typeof value === "string") hold(environmentTextTokens(value));
    else if (typeof value === "number") {
      if (Number.isFinite(value)) hold([[numberKey(value)]]);
    } else if (typeof value === "object" && value !== null && !visited.has(value)) {
      visited.add(value);
      for (const item of Array.isArray(value) ? value : Object.values(value)) visit(item);
    }
  };
  for (const value of values) visit(value);
  return { byFirstKey };
}
