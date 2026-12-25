export type TextRange = readonly [number, number];

export type ClauseSegment = {
  readonly text: string;
  readonly start: number;
  readonly end: number;
};

export type SiteFramingResult = {
  readonly siteHint?: string;
  readonly consumedRange?: TextRange;
};

export type ResidualCoverageResult = {
  readonly covered: boolean;
  readonly unresolvedTokens: readonly string[];
  readonly unresolvedPhrases: readonly string[];
};

const SITE_FRAMING_PREFIX_RE =
  /^\s*on\s+([A-Za-z0-9][A-Za-z0-9.\s&'-]{0,84}?)\s*,/iu;

const SITE_FRAMING_TRAILING_CLAUSE_RE =
  /\s+(?:sorted|ordered|filtered)\s+(?:by|to)\b/iu;

const VIEW_CONTAINER_END_WORDS = new Set([
  "page", "screen", "view", "section", "panel", "feed", "list", "table",
  "grid", "queue", "board", "directory", "index", "portal", "catalog",
  "archive", "console", "dashboard", "site", "app", "results", "result",
  "home", "overview", "reference"
]);

const LEADING_DEMO_WORDS = new Set(["the", "this", "that", "my", "our", "your"]);

const NON_SITE_PREFIX_WORDS = new Set([
  "the", "a", "an", "this", "that", "my", "our", "your", "each", "every",
  "page", "screen", "view", "section", "panel", "step", "load", "start",
  "success", "error", "hover", "focus", "demand", "average", "monday",
  "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"
]);

const NON_CONTEXT_QUALIFIER_WORDS = new Set([
  "load", "start", "success", "error", "hover", "focus", "demand", "average",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
  "step", "each", "every", "any", "some", "all"
]);

const CLAUSE_VERBS_AFTER_AND_SRC =
  "(?:open|go\\s+to|navigate\\s+to|visit|head\\s+to|switch\\s+to|jump\\s+to|search(?:\\s+for)?|look\\s*up|query|(?:sort(?:ed)?|order(?:ed)?)(?:\\s+(?:the\\s+)?(?:results?|items?|products?|rows?|records?|entries|cards?|listings?|posts?|stories|papers?|packages?|crates?|questions?|books?|quests?|repos?|repositories|them|list))?\\s+by|filter(?:ed)?\\s+(?:to|by)|keep(?:ing)?\\s+only|only\\s+(?:keep|return|include|extract)|return|give|provide|output|report|extract|list|collect|scrape|read|fetch|export|gather|dump|pull|grab|retrieve|display|capture|compile|find\\s+the\\s+table|find\\s+the\\s+[a-z0-9\\s-]+\\s+table|flag|triage|escalate|approve|reject|dismiss|close|hide|delete|remove|publish|deploy|submit|fill|complete|buy|purchase|add|put|for\\s+each|deduplicat(?:e|ed)|dedup(?:e|ed)|exclud(?:e|ing)|with\\s+columns|as\\s+a\\s+(?:table|list|grid)|log\\s+(?:me\\s+)?out|sign\\s+(?:me\\s+)?(?:in|out)|email|send|notify|share|compare|compute|calculate|summarize|translate|upload|download|save|bookmark|follow|subscribe|comment|reply|upvote|vote|star|refresh|reload|wait|retry|expand|collapse)";

const CLAUSE_AND_BOUNDARY_RE = new RegExp(
  `\\s+(?:and\\s+then|then|and)\\s+(?=${CLAUSE_VERBS_AFTER_AND_SRC}\\b)`,
  "giu"
);

const ALLOWED_GLUE_WORDS = new Set([
  "a", "an", "the", "my", "our", "your", "its", "their", "his", "her",
  "this", "that", "these", "those", "it", "them", "one", "ones", "me", "us",
  "please", "kindly", "can", "could", "would", "you", "want", "need", "like",
  "to", "of", "in", "on", "at", "for", "from", "by", "with", "as", "into",
  "onto", "out", "up", "down", "back", "over", "about", "through", "via",
  "and", "then", "also", "next", "after", "finally", "plus", "while", "when",
  "is", "are", "was", "were", "be", "been", "being", "has", "have", "had",
  "all", "every", "each", "any", "some", "both", "only", "just", "very",
  "really", "actually", "currently", "here", "there", "now", "still", "again",
  "same", "first", "last", "matching", "corresponding", "given", "available",
  "shown", "displayed", "listed", "found", "visible", "returned", "extracted",
  "collected", "included", "data", "information", "info", "details", "fields",
  "field", "columns", "column", "table", "grid", "list", "results", "result",
  "items", "item", "records", "record", "rows", "row", "entries", "entry",
  "listings", "listing", "section", "page", "pages", "batch", "batches",
  "slice", "slices", "view", "screen", "panel", "site", "source", "order",
  "so", "than", "such", "per", "too", "etc", "e", "g", "i"
]);

/** Creates a character coverage mask over `text` for exact fail-closed span accounting. */
export function createSpanMask(length: number): boolean[] {
  return Array.from({ length }, () => false);
}

/** Marks `[start, end)` as consumed in the mask, clamped to valid string bounds. */
export function markRangeConsumed(mask: boolean[], start: number, end: number): void {
  const clampedStart = Math.max(0, Math.min(mask.length, start));
  const clampedEnd = Math.max(clampedStart, Math.min(mask.length, end));
  for (let idx = clampedStart; idx < clampedEnd; idx += 1) {
    mask[idx] = true;
  }
}

/** Marks every supplied `[start, end)` range as consumed in the mask. */
export function markRangesConsumed(mask: boolean[], ranges: readonly TextRange[]): void {
  for (const [start, end] of ranges) {
    markRangeConsumed(mask, start, end);
  }
}

/** Returns true when every character in `[start, end)` is already marked consumed. */
export function isRangeFullyConsumed(mask: readonly boolean[], start: number, end: number): boolean {
  const clampedStart = Math.max(0, Math.min(mask.length, start));
  const clampedEnd = Math.max(clampedStart, Math.min(mask.length, end));
  if (clampedEnd <= clampedStart) return true;
  for (let idx = clampedStart; idx < clampedEnd; idx += 1) {
    if (!mask[idx]) return false;
  }
  return true;
}

/** Returns true when any character in `[start, end)` is already marked consumed. */
export function isRangePartiallyConsumed(mask: readonly boolean[], start: number, end: number): boolean {
  const clampedStart = Math.max(0, Math.min(mask.length, start));
  const clampedEnd = Math.max(clampedStart, Math.min(mask.length, end));
  for (let idx = clampedStart; idx < clampedEnd; idx += 1) {
    if (mask[idx]) return true;
  }
  return false;
}

/** Extracts an optional leading site/view-context phrase like `"On Hacker News, ..."` or `"On this <Name> results page,"`. */
export function extractLeadingSiteFraming(text: string): SiteFramingResult {
  const match = SITE_FRAMING_PREFIX_RE.exec(text);
  if (match === null || match[1] === undefined) return {};
  const rawFull = match[1];
  const trailingClauseMatch = SITE_FRAMING_TRAILING_CLAUSE_RE.exec(rawFull);
  const hasTrailingDirective = trailingClauseMatch !== null;
  const candidateSlice = hasTrailingDirective ? rawFull.slice(0, trailingClauseMatch.index) : rawFull;
  const rawSite = candidateSlice.trim();
  if (rawSite.length === 0 || /^\d{4}-\d{2}-\d{2}$/u.test(rawSite)) return {};

  const words = rawSite.split(/\s+/u);
  const lowerWords = words.map((word) => word.toLowerCase());
  const endsWithContainer =
    lowerWords.length >= 2 && VIEW_CONTAINER_END_WORDS.has(lowerWords[lowerWords.length - 1]!);

  if (endsWithContainer) {
    const startIdx = LEADING_DEMO_WORDS.has(lowerWords[0]!) ? 1 : 0;
    const bodyWords = lowerWords.slice(startIdx, -1);
    if (bodyWords.length === 0) return {};
    if (bodyWords.some((word) => NON_CONTEXT_QUALIFIER_WORDS.has(word))) return {};
    const siteHint = words.slice(startIdx).join(" ").trim();
    const leadingLen = text.indexOf(rawFull);
    const consumedEnd = hasTrailingDirective
      ? leadingLen + trailingClauseMatch.index
      : match[0].length;
    return {
      siteHint,
      consumedRange: [0, consumedEnd]
    };
  }

  if (hasTrailingDirective) return {};
  if (lowerWords.some((word) => NON_SITE_PREFIX_WORDS.has(word))) {
    return {};
  }
  return {
    siteHint: rawSite,
    consumedRange: [0, match[0].length]
  };
}

/**
 * Splits an instruction into ordered top-level clauses while preserving quoted literals
 * and parenthetical modifiers (e.g. `(Show HN)`, `(newest first)`, `(clicking More once)`).
 */
export function splitGoalClauses(text: string, startOffset = 0): readonly ClauseSegment[] {
  const segments: ClauseSegment[] = [];
  const boundaries: Array<{ readonly start: number; readonly end: number }> = [];

  let inSingle = false;
  let inDouble = false;
  let parenDepth = 0;

  for (let idx = startOffset; idx < text.length; idx += 1) {
    const ch = text[idx]!;
    const prev = idx > 0 ? text[idx - 1] : undefined;
    if (ch === '"' && !inSingle && prev !== "\\") {
      inDouble = !inDouble;
      continue;
    }
    if (ch === "'" && !inDouble && prev !== "\\") {
      // Treat apostrophes inside words (e.g. "item's", "don't") as non-quote characters.
      const next = text[idx + 1];
      const isIntraWord = prev !== undefined && /[a-z0-9]/iu.test(prev) && next !== undefined && /[a-z0-9]/iu.test(next);
      if (!isIntraWord) {
        inSingle = !inSingle;
      }
      continue;
    }
    if (inSingle || inDouble) continue;
    if (ch === "(") {
      parenDepth += 1;
      continue;
    }
    if (ch === ")" && parenDepth > 0) {
      parenDepth -= 1;
      continue;
    }
    if (parenDepth > 0) continue;

    if (ch === ";" || ch === ",") {
      boundaries.push({ start: idx, end: idx + 1 });
      continue;
    }
    if (ch === "." || ch === "!" || ch === "?") {
      // Keep domain names / decimals such as `eldorado.gg`, `crates.io`, `12.4`, `4.0`.
      const next = text[idx + 1];
      const isIntraTokenDot = ch === "." && prev !== undefined && /[a-z0-9]/iu.test(prev) && next !== undefined && /[a-z0-9]/iu.test(next);
      if (!isIntraTokenDot) {
        boundaries.push({ start: idx, end: idx + 1 });
      }
    }
  }

  const pushSlice = (rawStart: number, rawEnd: number): void => {
    const slice = text.slice(rawStart, rawEnd);
    const leadingWs = slice.length - slice.trimStart().length;
    const trimmed = slice.trim();
    if (trimmed.length === 0) return;
    const start = rawStart + leadingWs;
    const end = start + trimmed.length;
    segments.push({ text: trimmed, start, end });
  };

  let cursor = startOffset;
  const rawSegments: ClauseSegment[] = [];
  for (const b of boundaries) {
    const slice = text.slice(cursor, b.start);
    const leadingWs = slice.length - slice.trimStart().length;
    const trimmed = slice.trim();
    if (trimmed.length > 0) {
      rawSegments.push({ text: trimmed, start: cursor + leadingWs, end: cursor + leadingWs + trimmed.length });
    }
    cursor = b.end;
  }
  if (cursor < text.length) {
    const slice = text.slice(cursor);
    const leadingWs = slice.length - slice.trimStart().length;
    const trimmed = slice.trim();
    if (trimmed.length > 0) {
      rawSegments.push({ text: trimmed, start: cursor + leadingWs, end: cursor + leadingWs + trimmed.length });
    }
  }

  for (const seg of rawSegments) {
    let localCursor = 0;
    const localBounds: Array<{ readonly start: number; readonly end: number }> = [];
    for (const match of seg.text.matchAll(CLAUSE_AND_BOUNDARY_RE)) {
      const mIndex = match.index;
      if (mIndex === undefined) continue;
      localBounds.push({ start: mIndex, end: mIndex + match[0].length });
    }
    if (localBounds.length === 0) {
      segments.push(seg);
      continue;
    }
    for (const lb of localBounds) {
      pushSlice(seg.start + localCursor, seg.start + lb.start);
      localCursor = lb.end;
    }
    pushSlice(seg.start + localCursor, seg.end);
  }

  return segments;
}

/** Computes residual unconsumed meaningful tokens/phrases for fail-closed coverage verification. */
export function computeResidualCoverage(
  text: string,
  mask: readonly boolean[],
  extraAllowedWords: ReadonlySet<string> = new Set()
): ResidualCoverageResult {
  const unresolvedPhrases: string[] = [];
  const unresolvedTokens: string[] = [];

  let runStart = -1;
  const flushRun = (endIdx: number): void => {
    if (runStart < 0) return;
    const rawChunk = text.slice(runStart, endIdx);
    runStart = -1;
    const cleaned = rawChunk
      .replace(/^[^a-zA-Z0-9{]+|[^a-zA-Z0-9}]+$/gu, "")
      .replace(/\s+/gu, " ")
      .trim();
    if (cleaned.length === 0) return;

    const rawTokens = cleaned
      .replace(/[{}()"'[\],;:!?]/gu, " ")
      .split(/\s+/u)
      .map((tok) => tok.replace(/^[./-]+|[./-]+$/gu, "").trim())
      .filter((tok) => tok.length > 0);

    const chunkUnresolved: string[] = [];
    for (const tok of rawTokens) {
      const lower = tok.toLowerCase();
      if (/^['’]?s$/u.test(lower)) continue;
      if (ALLOWED_GLUE_WORDS.has(lower) || extraAllowedWords.has(lower)) continue;
      // Preserve numbers, operators, and non-glue words as unresolved evidence.
      chunkUnresolved.push(tok);
    }

    if (chunkUnresolved.length > 0) {
      for (const tok of chunkUnresolved) {
        unresolvedTokens.push(tok);
      }
      const phrase = chunkUnresolved.join(" ");
      if (!unresolvedPhrases.includes(phrase)) {
        unresolvedPhrases.push(phrase);
      }
    }
  };

  for (let idx = 0; idx < text.length; idx += 1) {
    if (!mask[idx]) {
      if (runStart < 0) runStart = idx;
    } else {
      flushRun(idx);
    }
  }
  flushRun(text.length);

  return {
    covered: unresolvedTokens.length === 0,
    unresolvedTokens,
    unresolvedPhrases
  };
}
