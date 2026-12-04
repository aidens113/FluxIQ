import { environmentTextTokens } from "./split-tokens.ts";
import type { EnvironmentTextToken } from "./token-type.ts";

/** One whole token of a text: the keys it may be matched by, and where in the normalised text it stands. */
export type EnvironmentTextPiece = { readonly keys: readonly string[]; readonly from: number; readonly to: number };

const LETTER_OR_DIGIT = "\\p{L}\\p{M}\\p{N}";
// A number standing alone, else any run of letters, marks and digits: where `environmentTextTokens` ends a token too.
const PIECE = new RegExp(`(?<![${LETTER_OR_DIGIT}])[0-9]+(?:[.,][0-9]+)*(?![${LETTER_OR_DIGIT}])|[${LETTER_OR_DIGIT}]+`, "gu");

/**
 * A text's whole tokens and where each stands, for a screen that replaces only
 * what it matched. Positions are in `normalised`, the text in its compatibility
 * form (full-width digits as plain ones), which is how held values are compared.
 * A piece's keys are the ones a held value's tokens have (`environmentTextTokens`), and a
 * spelling that reads as several numbers is as many pieces in one place.
 */
export function environmentTextPieces(text: string): { readonly normalised: string; readonly pieces: readonly EnvironmentTextPiece[] } {
  const normalised = text.normalize("NFKC");
  const read = new Map<string, readonly EnvironmentTextToken[]>();
  const pieces: EnvironmentTextPiece[] = [];
  for (const match of normalised.matchAll(PIECE)) {
    const spelling = match[0];
    let tokens = read.get(spelling);
    if (tokens === undefined) {
      tokens = environmentTextTokens(spelling);
      read.set(spelling, tokens);
    }
    // A number too great to read has no key, and is never matched.
    for (const keys of tokens) if (keys.length > 0) pieces.push({ keys, from: match.index, to: match.index + spelling.length });
  }
  return { normalised, pieces };
}
