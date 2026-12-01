import type { EnvironmentHeldValues } from "./held-values-type.ts";
import { environmentTextTokens } from "./split-tokens.ts";
import type { EnvironmentTextToken } from "./token-type.ts";

/**
 * True when `text` contains a held value as a whole token or a whole run of tokens. Boundaries follow Unicode letters
 * and digits and case is ignored, so "on" is not found inside "Connection" and "SAVE" finds "save". A number is compared
 * as a number: 4821 is found in "4821.00" and in "4,821". A value of several words is found only as those words in order,
 * with only spaces or punctuation between them. A held value that is empty or blank is never found.
 */
export function environmentTextHoldsValue(text: string, held: EnvironmentHeldValues): boolean {
  if (held.byFirstKey.size === 0) return false;
  const tokens = environmentTextTokens(text);
  for (let start = 0; start < tokens.length; start += 1) {
    for (const key of tokens[start]!) {
      for (const sequence of held.byFirstKey.get(key) ?? []) if (matchesAt(tokens, start, sequence)) return true;
    }
  }
  return false;
}

function matchesAt(tokens: readonly EnvironmentTextToken[], start: number, sequence: readonly EnvironmentTextToken[]): boolean {
  if (start + sequence.length > tokens.length) return false;
  return sequence.every((wanted, offset) => wanted.some((key) => tokens[start + offset]!.includes(key)));
}
