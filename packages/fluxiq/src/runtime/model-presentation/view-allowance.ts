import { modelPresentationBudget } from "./budget.ts";

/**
 * The one allowance a model's view is held to when a site presents a value that
 * has no allowance of its own: estimated tokens (`utf8-bytes/3`, never a
 * tokenizer count). It is the same figure the downstream page view uses for a
 * page (`domain/src/page-view/lean/allowance.ts`, 20,000). A site that shares a
 * prompt with others draws on this one allowance; it never owns a count of
 * records, items or characters.
 */
export const MODEL_VIEW_ALLOWANCE_TOKENS = 20_000;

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
 * the last entry, which always stays (the entry a run stopped at): `index`
 * lists the positions shown, `leftOut` counts those between.
 */
export function modelViewFirstAndLast<T>(entries: readonly T[], allowanceTokens: number = MODEL_VIEW_ALLOWANCE_TOKENS, size: Sizer<T> = sizeOfEntry): { index: number[]; leftOut: number } {
  const all = entries.map((_, index) => index);
  if (!entries.length) return { index: all, leftOut: 0 };
  const sizes = entries.map(size);
  if (sizes.reduce((sum, each) => sum + each, 0) <= allowanceTokens) return { index: all, leftOut: 0 };
  const last = entries.length - 1;
  let used = sizes[last]!;
  const index: number[] = [];
  for (let at = 0; at < last; at += 1) {
    used += sizes[at]!;
    if (used > allowanceTokens) break;
    index.push(at);
  }
  return { index: [...index, last], leftOut: last - index.length };
}

/** Text whole while it fits the allowance; past it, its leading part, and the estimated tokens left out. */
export function modelViewText(text: string, allowanceTokens: number = MODEL_VIEW_ALLOWANCE_TOKENS): { text: string; leftOutTokens: number } {
  const room = modelPresentationBudget.bytes(allowanceTokens) ?? 0;
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= room) return { text, leftOutTokens: 0 };
  const kept = bytes.subarray(0, room).toString("utf8").replace(/\uFFFD+$/u, "");
  return { text: kept, leftOutTokens: modelPresentationBudget.tokens(bytes.length - Buffer.byteLength(kept, "utf8")) };
}

/** The plain sentence for the model about what a view left out; estimates are named as estimates. */
export function modelViewLeftOutSaid(leftOut: number, what: string, howToSeeTheRest?: string): string {
  return `${leftOut} more ${what} did not fit the allowance for this view (an estimated ${MODEL_VIEW_ALLOWANCE_TOKENS} tokens) and are left out.${howToSeeTheRest ? ` ${howToSeeTheRest}` : ""}`;
}
