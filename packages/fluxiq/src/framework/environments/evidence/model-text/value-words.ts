const WORD = /[\p{L}\p{M}\p{N}]+/gu;

/**
 * The words of a value as the projection compares them: runs of letters, marks
 * and digits of any script, normalised and lower-cased, so `Pay`, `PAY` and a
 * full-width spelling read alike. Everything else only separates.
 */
export function environmentValueWords(text: string): string[] {
  return text.normalize("NFKC").toLowerCase().match(WORD) ?? [];
}
