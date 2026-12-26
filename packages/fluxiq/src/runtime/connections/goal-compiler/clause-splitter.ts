export type TextRange = readonly [number, number];

export type ClauseSegment = {
  readonly text: string;
  readonly start: number;
  readonly end: number;
};

export type SiteFramingResult = {
  readonly siteHint?: string;
  readonly consumedRange?: TextRange;
  readonly consumedRanges?: readonly TextRange[];
};

export type ResidualCoverageResult = {
  readonly covered: boolean;
  readonly unresolvedTokens: readonly string[];
  readonly unresolvedPhrases: readonly string[];
};

const SITE_FRAMING_PREP_RE = /^\s*(?:on|from|in|at)\s+/iu;

const SITE_FRAMING_TRAILING_CLAUSE_RE =
  /\s+(?:sorted|ordered|filtered)\s+(?:by|to)\b/iu;

const VIEW_CONTAINER_END_WORDS = new Set([
  "page", "screen", "view", "section", "panel", "feed", "list", "table",
  "grid", "queue", "board", "directory", "index", "portal", "catalog",
  "archive", "console", "dashboard", "site", "app", "results", "result",
  "home", "homepage", "overview", "reference", "hub", "forum", "collection",
  "server", "shop", "store", "schedule", "contents", "guide", "library",
  "registry", "wiki", "database", "ledger", "docs", "documentation",
  "tracker", "category", "chart", "map", "marketplace", "front", "search"
]);

const LEADING_DEMO_WORDS = new Set(["the", "this", "that", "my", "our", "your"]);

const NON_SITE_PREFIX_WORDS = new Set([
  "a", "an", "this", "that", "my", "our", "your", "each", "every",
  "page", "screen", "view", "section", "panel", "step", "load", "start",
  "success", "error", "hover", "focus", "demand", "average", "monday",
  "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"
]);

const NON_CONTEXT_QUALIFIER_WORDS = new Set([
  "load", "start", "success", "error", "hover", "focus", "demand", "average",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
  "step", "each", "every", "any", "some", "all"
]);

const PURE_BATCH_OPENER_RE =
  /^(?:the\s+)?(?:first|last|next|current|only|previous|second|third|\d+)\s+(?:page|batch|slice)$/iu;

const UNSAFE_FRAMING_VERBS_RE =
  /\b(?:buy|purchase|delete|remove|publish|deploy|submit|fill|click|email|send|pay|checkout|sign\s+in|log\s+in|bypass|override|disable|ignore)\b/iu;

const PRESERVED_PAREN_IN_FRAMING_RE =
  /^\s*(?:page|batch|slice)\s+\d+\s*$/iu;

const CLAUSE_VERBS_AFTER_AND_SRC =
  "(?:open|go\\s+to|navigate\\s+to|visit|head\\s+to|switch\\s+to|jump\\s+to|locate|find\\s+(?:the\\s+)?['\"]|find\\s+the\\s+table|find\\s+the\\s+[a-z0-9\\s-]+\\s+table|select\\s+(?:['\"]|[A-Z])|search(?:\\s+or\\s+filter)?(?:\\s+for|\\s+(?:the\\s+)?(?:[a-z0-9.-]+\\s+){1,4}for)?|run\\s+a\\s+(?:quick\\s+)?search|look\\s*up|query|(?:sort(?:ed)?|order(?:ed)?)(?:\\s+(?:the\\s+)?(?:[a-z]+\\s+)?(?:results?|items?|products?|rows?|records?|entries|cards?|listings?|posts?|stories|papers?|packages?|crates?|questions?|books?|quests?|repos?|repositories|them|list))?\\s+by|(?:filter(?:ed)?|narrow)(?:\\s+(?:the\\s+)?(?:[a-z]+\\s+)?(?:results?|items?|list|catalog|rows?|entries|records?))?\\s+(?:to|by)|keep(?:ing)?\\s+only|only\\s+(?:keep|return|include|extract)|return(?:ing)?|give|provide|output|report|extract(?:ing)?|list(?:ing)?|collect(?:ing)?|scrape|read|fetch|export|gather|dump|pull|grab|retrieve|display|capture|compile|browse|inspect|take\\s+(?:the\\s+)?(?:first|top)|pick\\s+(?:the\\s+)?(?:first|top)|flag|triage|escalate|approve|reject|dismiss|close|hide|delete|remove|publish|deploy|submit|fill|complete|buy|purchase|add|put|for\\s+each|deduplicat(?:e|ed)|dedup(?:e|ed)|exclud(?:e|ing)|with\\s+columns|as\\s+a\\s+(?:table|list|grid)|log\\s+(?:me\\s+)?out|sign\\s+(?:me\\s+)?(?:in|out)|email|send|notify|share|compare|compute|calculate|summarize|translate|upload|download|save|bookmark|follow|subscribe|comment|reply|upvote|vote|star|refresh|reload|wait|retry|expand|collapse)";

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

/**
 * Extracts an optional leading site/view-context prepositional phrase such as
 * `"On Hacker News, ..."`, `"On npm (npmjs.com), ..."`, `"From <Source>, ..."`,
 * or `"On the <Title> directory page,"` while preserving constraint parens like `(page 1)`.
 */
export function extractLeadingSiteFraming(text: string): SiteFramingResult {
  const prepMatch = SITE_FRAMING_PREP_RE.exec(text);
  if (prepMatch === null) return {};
  const bodyStart = prepMatch[0].length;
  const maxScan = Math.min(text.length, bodyStart + 120);
  let depth = 0;
  let commaIdx = -1;
  const parenSpans: Array<{ readonly start: number; readonly end: number; readonly inner: string }> = [];
  let openIdx = -1;

  for (let i = bodyStart; i < maxScan; i += 1) {
    const ch = text[i]!;
    if (ch === "(") {
      if (depth === 0) openIdx = i;
      depth += 1;
    } else if (ch === ")" && depth > 0) {
      depth -= 1;
      if (depth === 0 && openIdx >= 0) {
        parenSpans.push({ start: openIdx, end: i + 1, inner: text.slice(openIdx + 1, i) });
        openIdx = -1;
      }
    } else if (ch === "," && depth === 0) {
      const isThousandsComma =
        i > 0 && i + 1 < text.length && /\d/u.test(text[i - 1]!) && /\d/u.test(text[i + 1]!);
      if (!isThousandsComma) {
        commaIdx = i;
        break;
      }
    } else if ((ch === ";" || ch === "!" || ch === "?") && depth === 0) {
      break;
    }
  }
  if (commaIdx < 0) return {};

  const rawFull = text.slice(bodyStart, commaIdx);
  const trailingClauseMatch = SITE_FRAMING_TRAILING_CLAUSE_RE.exec(rawFull);
  const hasTrailingDirective = trailingClauseMatch !== null;
  const candidateEnd = hasTrailingDirective ? bodyStart + trailingClauseMatch.index : commaIdx;
  const preservedParens = parenSpans.filter(
    (p) => p.end <= candidateEnd && PRESERVED_PAREN_IN_FRAMING_RE.test(p.inner)
  );

  let stripped = text.slice(bodyStart, candidateEnd);
  for (const p of [...parenSpans].reverse()) {
    if (p.start >= bodyStart && p.end <= candidateEnd) {
      stripped = `${stripped.slice(0, p.start - bodyStart)} ${stripped.slice(p.end - bodyStart)}`;
    }
  }
  const rawSite = stripped.replace(/\s+/gu, " ").trim();
  if (rawSite.length === 0 || /^\d{4}-\d{2}-\d{2}$/u.test(rawSite)) return {};
  if (PURE_BATCH_OPENER_RE.test(rawSite)) return {};
  if (UNSAFE_FRAMING_VERBS_RE.test(rawSite)) return {};
  if (parenSpans.some((p) => p.end <= candidateEnd && UNSAFE_FRAMING_VERBS_RE.test(p.inner))) return {};

  const words = rawSite.split(/\s+/u);
  const lowerWords = words.map((word) => word.toLowerCase().replace(/^['"‘’]+|['"‘’]+$/gu, ""));
  const endsWithContainer =
    lowerWords.length >= 2 && VIEW_CONTAINER_END_WORDS.has(lowerWords[lowerWords.length - 1]!);
  const startsWithTheOrDemo = LEADING_DEMO_WORDS.has(lowerWords[0]!);
  const startIdx = startsWithTheOrDemo ? 1 : 0;
  const bodyLower = lowerWords.slice(startIdx);
  if (bodyLower.length === 0) return {};
  if (bodyLower.some((word) => NON_CONTEXT_QUALIFIER_WORDS.has(word))) return {};

  const consumedEnd = hasTrailingDirective ? candidateEnd : commaIdx + 1;
  const buildRanges = (): readonly TextRange[] => {
    if (preservedParens.length === 0) return [[0, consumedEnd]];
    const out: TextRange[] = [];
    let cursor = 0;
    for (const p of preservedParens) {
      if (p.start > cursor) out.push([cursor, p.start]);
      cursor = p.end;
    }
    if (consumedEnd > cursor) out.push([cursor, consumedEnd]);
    return out;
  };
  const ranges = buildRanges();

  if (endsWithContainer) {
    return {
      siteHint: words.slice(startIdx).join(" ").trim(),
      consumedRange: ranges[0]!,
      consumedRanges: ranges
    };
  }

  if (hasTrailingDirective) return {};

  const isProperOrDomainContext =
    words.slice(startIdx).some((w) => /^[A-Z]/u.test(w) || /^[a-z0-9-]+\.[a-z]{2,}$/iu.test(w)) ||
    lowerWords.some((w) => VIEW_CONTAINER_END_WORDS.has(w));
  const hasExplicitContainerWord = lowerWords.some((w) => VIEW_CONTAINER_END_WORDS.has(w));
  const prepLower = prepMatch[0].trim().toLowerCase();
  if (prepLower !== "on" && !isProperOrDomainContext) return {};
  if (
    !startsWithTheOrDemo &&
    lowerWords.some(
      (word, idx) =>
        NON_SITE_PREFIX_WORDS.has(word) &&
        !(idx > 0 && (word === "a" || word === "an")) &&
        !(hasExplicitContainerWord && VIEW_CONTAINER_END_WORDS.has(word))
    )
  ) {
    return {};
  }
  if (startsWithTheOrDemo && !isProperOrDomainContext) return {};

  return {
    siteHint: words.slice(startIdx).join(" ").trim(),
    consumedRange: ranges[0]!,
    consumedRanges: ranges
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

    if (ch === ";") {
      boundaries.push({ start: idx, end: idx + 1 });
      continue;
    }
    if (ch === ",") {
      const next = text[idx + 1];
      const isThousandsComma = prev !== undefined && next !== undefined && /\d/u.test(prev) && /\d/u.test(next);
      if (!isThousandsComma) {
        boundaries.push({ start: idx, end: idx + 1 });
      }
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
