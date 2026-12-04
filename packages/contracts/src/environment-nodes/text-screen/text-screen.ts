import { environmentHeldSpans } from "./spans.ts";
import type { EnvironmentHeldValues } from "./held-values-type.ts";

/** What stands in a client's text where a secret stood. */
const WITHHELD = "[withheld]";

/**
 * The screen of a client's own words (a message, a code, a failure's words), and of nothing else: what a client captured
 * is data, and is never searched. Where a text repeats a held secret as a whole token or run of tokens, in any case and
 * any spelling of a number, that span alone is replaced; a text that repeats none is kept exactly as it is. `texts` are
 * every text the screen is asked of, read once.
 */
export function environmentTextScreen(held: EnvironmentHeldValues, texts: readonly (string | undefined)[]): { repeats(text: string): boolean; screened(text: string): string } {
  const spans = environmentHeldSpans(held, texts.filter((text) => text !== undefined));
  return {
    repeats: (text) => spans(text).spans.length > 0,
    screened: (text) => {
      const found = spans(text);
      if (found.spans.length === 0) return text;
      let out = "";
      let from = 0;
      for (const span of found.spans) {
        out += `${found.normalised.slice(from, span.from)}${WITHHELD}`;
        from = span.to;
      }
      return out + found.normalised.slice(from);
    }
  };
}
