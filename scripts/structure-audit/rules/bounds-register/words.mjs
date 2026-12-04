// The words that make a name a bound name, and how a name is split into words.
// The bounds-register rule (./bounds-register.rule.mjs) explains why; this file
// is only the vocabulary, kept apart so it can be measured word by word.

// The words of the first version: a name that says it limits.
export const BASE_WORDS = new Set([
  "max", "maximum", "min", "minimum", "limit", "retained", "remembered", "keep", "kept", "most",
  "cap", "capped", "bound", "budget", "ceiling", "allowance", "truncate", "cutoff"
]);

// Words that name how often, how far or how long something runs before it ends
// or cuts (t1131 finding 16): `DEFAULT_STEPS`, `REFUSED_ROUNDS_BEFORE_SETUP`,
// `PENDING_ASK_WINDOW`, `LISTED_FLOWS`, `ASK_TIMEOUT_MS`.
export const EXTRA_WORDS = new Set([
  "attempt", "retry", "round", "step", "pass", "page", "window", "timeout", "deadline", "shown", "listed", "recent", "history"
]);

// Words that make a name a bound only for a constant (a declaration or a class
// property): in an object literal or a parameter, `size` and `count` and `length`
// are ordinary data.
export const CONSTANT_WORDS = new Set(["count", "size", "length"]);

// The words a name is spelled with, split the way web-vocabulary splits them:
// camel and acronym boundaries become breaks, as does anything not a letter or a
// digit. `CAPTURE_X` is `capture x`; `DOMAIN` is the one word `domain`.
export function wordsOf(name) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .flatMap((part) => (part ? [part.toLowerCase()] : []));
}

// A word and its singular spellings: a trailing "s", "es", or "ies" for "y".
function spellings(word) {
  const found = [word];
  if (word.endsWith("ies")) found.push(`${word.slice(0, -3)}y`);
  if (word.endsWith("es")) found.push(word.slice(0, -2));
  if (word.endsWith("s")) found.push(word.slice(0, -1));
  return found;
}

const inSet = (set, word) => spellings(word).some((spelling) => set.has(spelling));

/**
 * The bound words in a name, per the vocabularies in play. `constant` adds
 * count, size and length. `extra` is the set of EXTRA_WORDS in force (the
 * default is all of them; the measurement passes smaller sets).
 */
export function boundWordsOf(name, { constant = false, extra = EXTRA_WORDS } = {}) {
  if (typeof name !== "string") return [];
  return wordsOf(name).filter((word) => inSet(BASE_WORDS, word) || inSet(extra, word) || (constant && inSet(CONSTANT_WORDS, word)));
}

/** Whether the name has a word of the first vocabulary (a name that says it limits). */
export const hasBaseWord = (name) => typeof name === "string" && wordsOf(name).some((word) => inSet(BASE_WORDS, word));

export const isBoundName = (name, options) => boundWordsOf(name, options).length > 0;
