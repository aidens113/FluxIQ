/** A number as a view writes it, thousands separators and a fraction included. */
const NUMBER = /\d+(?:[.,]\d+)*/gu;
/** A word's plural ending, so "1 ticket" and "2 tickets" are the same words around their number. */
const PLURAL = /(\p{L})e?s\b/gu;

/** Whether `now` is `was` with one number risen, and nothing else changed but a plural ending. */
export function environmentWordsRose(was: string, now: string): boolean {
  const before = was.match(NUMBER) ?? [];
  const after = now.match(NUMBER) ?? [];
  if (before.length !== after.length || aroundNumbers(was) !== aroundNumbers(now)) return false;
  const differ = before.flatMap((number, index) => (number === after[index] ? [] : [index]));
  const at = differ.length === 1 ? differ[0]! : undefined;
  return at !== undefined && numeric(after[at]!) > numeric(before[at]!);
}

function aroundNumbers(words: string): string {
  return words.replace(NUMBER, "#").replace(PLURAL, "$1");
}

function numeric(text: string): number {
  return Number.parseFloat(text.replace(/,/gu, ""));
}
