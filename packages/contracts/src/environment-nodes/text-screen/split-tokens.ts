import { numberTokenKeys } from "./number-token-keys.ts";
import type { EnvironmentTextToken } from "./token-type.ts";

const LETTER_OR_DIGIT = "\\p{L}\\p{M}\\p{N}";
// A number: ASCII digits with `.` or `,` between digit groups, standing alone (no letter or digit touches either end).
const NUMBER = `(?<![${LETTER_OR_DIGIT}])[0-9]+(?:[.,][0-9]+)*(?![${LETTER_OR_DIGIT}])`;
// Any other run of letters, marks and digits in any script is one word.
const WORD = `[${LETTER_OR_DIGIT}]+`;
const TOKEN = new RegExp(`${NUMBER}|${WORD}`, "gu");
const NUMBER_PARTS = /[0-9]+/g;

/**
 * Splits text into whole tokens with Unicode-aware boundaries: a run of letters, marks and digits of any script is a
 * word, and anything else (spaces, punctuation, symbols) only separates. Text is normalised (compatibility forms such as
 * full-width digits become plain ones) and lower-cased first, so matching is case-insensitive. A number carries a key
 * for each reading of its spelling.
 */
export function environmentTextTokens(text: string): readonly EnvironmentTextToken[] {
  const tokens: EnvironmentTextToken[] = [];
  for (const match of text.normalize("NFKC").toLowerCase().matchAll(TOKEN)) {
    const spelling = match[0];
    if (!/^[0-9]/.test(spelling) || /[^0-9.,]/.test(spelling)) {
      tokens.push([`w:${spelling}`]);
      continue;
    }
    const keys = numberTokenKeys(spelling);
    if (keys.length > 0) tokens.push(keys);
    else for (const part of spelling.match(NUMBER_PARTS) ?? []) tokens.push(numberTokenKeys(part));
  }
  return tokens;
}
