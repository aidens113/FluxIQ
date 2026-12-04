import type { EnvironmentHeldValues } from "./held-values-type.ts";
import { numberKey } from "./number-token-keys.ts";
import { environmentTextTokens } from "./split-tokens.ts";
import { environmentValueToldApart } from "./told-apart.ts";
import type { EnvironmentTextToken } from "./token-type.ts";

/**
 * Secret values as what text is checked against. Every string becomes its whole tokens (one value may be several words),
 * every finite number one number, and a list, a map's values or a box's numbers are walked to those. A flag says one bit
 * and is left out, and so is a value that cannot be told apart from ordinary words (`environmentValueToldApart`), which
 * is never searched for. A map's keys are not values and are left out.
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
  // What is left to walk, the next one last: a list rather than calls inside calls, so depth never matters.
  const left: unknown[] = [...values].reverse();
  while (left.length > 0) {
    const value = left.pop();
    if (typeof value === "string") {
      if (environmentValueToldApart(value)) hold(environmentTextTokens(value));
    } else if (typeof value === "number") {
      if (Number.isFinite(value) && environmentValueToldApart(String(value))) hold([[numberKey(value)]]);
    } else if (typeof value === "object" && value !== null && !visited.has(value)) {
      visited.add(value);
      const items: readonly unknown[] = Array.isArray(value) ? value : Object.values(value);
      for (let index = items.length - 1; index >= 0; index -= 1) left.push(items[index]);
    }
  }
  return { byFirstKey };
}
