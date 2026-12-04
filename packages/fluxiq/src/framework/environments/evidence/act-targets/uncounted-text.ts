/** A word that is a count or a price: some figure, whatever sign or letters stand against it. */
const FIGURE = /\d/u;
/** A bare figure the next word may be the unit of ("2 items", "12.50 USD"): nothing follows its last digit but a closing sign. */
const BEFORE_UNIT = /\d\p{Sc}?$/u;
const EDGE = /^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu;

/**
 * A label without the counts and prices in it, which change on one control while
 * it stays the same one: every word with a figure, the unit after a bare one, and
 * the signs left at the edges of words. A label that says only a figure is left
 * empty. Read of a text already normalized for comparing.
 */
export function environmentUncountedText(text: string): string {
  const words = text.split(/\s+/u).filter(Boolean);
  return words.flatMap((word, at) => {
    if (FIGURE.test(word)) return [];
    const before = words[at - 1];
    if (before !== undefined && BEFORE_UNIT.test(before) && /^\p{L}/u.test(word)) return [];
    const bare = word.replace(EDGE, "");
    return bare ? [bare] : [];
  }).join(" ");
}
