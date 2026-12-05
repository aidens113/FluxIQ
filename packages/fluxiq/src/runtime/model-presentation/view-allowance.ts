import { modelPresentationBudget } from "./budget.ts";

/**
 * The one allowance a model's view is held to when a site presents a value that
 * has no allowance of its own: estimated tokens (`utf8-bytes/3`, never a
 * tokenizer count). It is the same figure the downstream page view uses for a
 * page (`domain/src/page-view/lean/allowance.ts`, 20,000). A request section
 * (a feedback, a draft, a refusal) draws on one allowance across its fields and
 * entries, in order (`modelViewAllowance`); it never owns a count of records,
 * items or characters. Only what the model is shown is held to it: stored data,
 * deterministic checks and replay stay whole.
 */
export const MODEL_VIEW_ALLOWANCE_TOKENS = 20_000;

/** Compact sample of rows shown in tool answers so read/processing previews stay small while 100% of rows stay in the dataset. */
export const MODEL_VIEW_PREVIEW_ROWS = 5;

/** Compact sample of per-condition left-out labels shown in result-processing answers while the judge receives the full list. */
export const MODEL_VIEW_PREVIEW_LEFT_OUT = 5;

/**
 * The room a section holds back from the allowance for the one plain sentence that says what its view left
 * out (an estimate, generous for the sentences `modelViewLeftOutSaid` and the sites make), so a view and its
 * sentence together stay within the allowance.
 */
export const MODEL_VIEW_LEFT_OUT_SAID_TOKENS = 100;

/** The estimated tokens of text, or of the JSON a value encodes to. */
export function modelViewTokens(value: unknown): number {
  const text = typeof value === "string" ? value : JSON.stringify(value) ?? "";
  return modelPresentationBudget.tokens(modelPresentationBudget.utf8(text));
}

/** What a site fitted to the allowance shows, and how many entries it left out. */
export type ModelViewFit<T> = { shown: T[]; leftOut: number };

type Sizer<T> = (entry: T) => number;

const sizeOfEntry = <T>(entry: T): number => modelViewTokens(entry);

/**
 * `entries` in order, every one while their estimated size together fits the
 * allowance. Past it, the leading entries that fit, and the count left out.
 */
export function modelViewFirst<T>(entries: readonly T[], allowanceTokens: number = MODEL_VIEW_ALLOWANCE_TOKENS, size: Sizer<T> = sizeOfEntry): ModelViewFit<T> {
  let used = 0;
  let count = 0;
  for (const entry of entries) {
    used += size(entry);
    if (used > allowanceTokens) break;
    count += 1;
  }
  return { shown: entries.slice(0, count), leftOut: entries.length - count };
}

/** Like `modelViewFirst`, but past the allowance it is the newest (trailing) entries that stay, still in order. */
export function modelViewLast<T>(entries: readonly T[], allowanceTokens: number = MODEL_VIEW_ALLOWANCE_TOKENS, size: Sizer<T> = sizeOfEntry): ModelViewFit<T> {
  let used = 0;
  let from = entries.length;
  while (from > 0) {
    used += size(entries[from - 1]!);
    if (used > allowanceTokens) break;
    from -= 1;
  }
  return { shown: entries.slice(from), leftOut: from };
}

/**
 * Whole while it fits. Past the allowance, the leading entries that fit beside
 * the last entry, which always stays (the entry a run stopped at), and the
 * count left out between. The last entry is reserved first: when it alone is
 * larger than the allowance, `shortenLast` makes it fit (`tokens` is the whole
 * allowance), so nothing returned exceeds the allowance, ever. `shortenLast`
 * must return an entry whose `size` is within `tokens`; one that is not is not
 * shown, and `lastLeftOut` says so.
 */
export function modelViewFirstAndLast<T>(
  entries: readonly T[],
  allowanceTokens: number,
  size: Sizer<T>,
  shortenLast: (entry: T, tokens: number) => T
): { shown: T[]; leftOut: number; lastLeftOut: boolean } {
  if (!entries.length) return { shown: [], leftOut: 0, lastLeftOut: false };
  const sizes = entries.map(size);
  if (sizes.reduce((sum, each) => sum + each, 0) <= allowanceTokens) return { shown: [...entries], leftOut: 0, lastLeftOut: false };
  const last = entries.length - 1;
  const lastEntry = sizes[last]! > allowanceTokens ? shortenLast(entries[last]!, allowanceTokens) : entries[last]!;
  const lastSize = size(lastEntry);
  if (lastSize > allowanceTokens) return { shown: [], leftOut: last, lastLeftOut: true };
  let used = lastSize;
  const shown: T[] = [];
  for (let at = 0; at < last; at += 1) {
    used += sizes[at]!;
    if (used > allowanceTokens) break;
    shown.push(entries[at]!);
  }
  return { shown: [...shown, lastEntry], leftOut: last - shown.length, lastLeftOut: false };
}

/** Text whole while it fits the allowance; past it, its leading part, and the estimated tokens left out. */
export function modelViewText(text: string, allowanceTokens: number = MODEL_VIEW_ALLOWANCE_TOKENS): { text: string; leftOutTokens: number } {
  const room = modelPresentationBudget.bytes(Math.floor(Math.max(0, allowanceTokens))) ?? 0;
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= room) return { text, leftOutTokens: 0 };
  const kept = bytes.subarray(0, room).toString("utf8").replace(/�+$/u, "");
  return { text: kept, leftOutTokens: modelPresentationBudget.tokens(bytes.length - Buffer.byteLength(kept, "utf8")) };
}

/** Room kept back, when text is shortened, for the plain sentence that says how much was left out (an estimate). */
const LEFT_OUT_NOTE_TOKENS = 40;

/** One allowance a request section's fields and entries draw from, in order. */
export type ModelViewAllowance = {
  /** The estimated tokens not yet spent. */
  readonly left: number;
  /**
   * The text, whole while it fits what is left; past it, its leading part and a plain sentence
   * that says how many estimated tokens were left out. What is shown is spent.
   */
  text(text: string): string;
  /** The leading entries that fit what is left, in order (all of them while they fit), and how many were left out; what is shown is spent. */
  first<T>(entries: readonly T[]): ModelViewFit<T>;
};

/**
 * A fresh allowance for one request section (`tokens` defaults to the whole model-view allowance).
 * Once spent, a field still says in one short sentence that it was left out; that sentence is the
 * only thing a spent allowance adds.
 */
export function modelViewAllowance(tokens: number = MODEL_VIEW_ALLOWANCE_TOKENS): ModelViewAllowance {
  let left = Math.floor(Math.max(0, tokens));
  return {
    get left() { return left; },
    text(text: string): string {
      const whole = modelViewTokens(text);
      if (whole <= left) {
        left -= whole;
        return text;
      }
      const within = modelViewText(text, left - LEFT_OUT_NOTE_TOKENS);
      left = 0;
      const note = `(an estimated ${within.leftOutTokens} more tokens of this text are left out)`;
      const kept = within.text.trimEnd();
      return kept ? `${kept}... ${note}` : note;
    },
    first<T>(entries: readonly T[]): ModelViewFit<T> {
      // Sized as the JSON the entry prints as, with the comma that follows it.
      const jsonSize = (entry: T): number => modelViewTokens(JSON.stringify(entry) ?? "") + 1;
      const fit = modelViewFirst(entries, left, jsonSize);
      left = fit.leftOut ? 0 : left - fit.shown.reduce((sum, entry) => sum + jsonSize(entry), 0);
      return fit;
    }
  };
}

/** The plain sentence for the model about what a view left out; estimates are named as estimates. */
export function modelViewLeftOutSaid(leftOut: number, what: string, howToSeeTheRest?: string): string {
  return `${leftOut} more ${what} did not fit the allowance for this view (an estimated ${MODEL_VIEW_ALLOWANCE_TOKENS} tokens) and are left out.${howToSeeTheRest ? ` ${howToSeeTheRest}` : ""}`;
}
