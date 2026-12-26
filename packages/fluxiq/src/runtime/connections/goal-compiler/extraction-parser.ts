import type {
  ExtractionPolicy,
  ExtractionSort,
  GoalSelection,
  GoalSelectionDirection
} from "@fluxiq/contracts/connections";
import type { TextRange } from "./clause-splitter.ts";
import { SHARED_SORT_DIR_SRC, parseSortDirectionHint } from "./syntax-coverage.ts";

export type ParsedExtractionDirectives = {
  readonly batchLimit?: number;
  readonly rowLimit?: number;
  readonly dedupeBy?: "all" | readonly string[];
  readonly preserveOrder?: boolean;
  readonly fields?: readonly string[];
  readonly optionalFields?: readonly string[];
  readonly sort?: ExtractionSort;
  readonly sortOrders: readonly ExtractionSort[];
  readonly select?: GoalSelection;
  readonly sourceHint?: string;
  readonly hasSortClause: boolean;
  readonly hasVagueColumnsPhrase: boolean;
  readonly consumedRanges: readonly TextRange[];
  readonly consumedSpans: readonly string[];
  readonly contradictions: readonly string[];
  readonly trace: readonly string[];
};

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10
};

const NUM_TOKEN_SRC = "(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)";

const ADVANCE_ONCE_RE = new RegExp(
  `\\(?\\s*\\b(?:(?:clicking|pressing|activating|following|loading|hitting|using|selecting|advancing(?:\\s+or\\s+loading\\s+more)?)\\s+(?:the\\s+)?(?:["']?(?:more|next|older|show\\s+more|load\\s+more|next\\s+page)["']?\\s+)?)(once|twice|${NUM_TOKEN_SRC}\\s+times?)(?:\\s+to\\s+(?:reach|get\\s+to|load|view|fetch)\\s+(?:page|batch|slice)\\s+${NUM_TOKEN_SRC})?(?:,?\\s*(?:and\\s+)?stopping\\s+after\\s+(?:page|batch|slice)\\s+${NUM_TOKEN_SRC})?\\b\\s*\\)?`,
  "giu"
);

const STOPPING_AFTER_BATCH_RE = new RegExp(
  `\\(?\\s*\\bstopping\\s+after\\s+(?:page|batch|slice)\\s+${NUM_TOKEN_SRC}\\b\\s*\\)?`,
  "giu"
);

const BATCH_LIMIT_RE = new RegExp(
  `\\b(?:(?:(?:go|step|walk|browse|traverse|read|scan|paginate|iterate|loop|look|check|cycle|page)\\s+through|across|from|over|for|through|on|in)\\s+)?(?:the\\s+)?(?:first|next|those|these|up\\s+to|at\\s+most|last|only\\s+(?:the\\s+)?first)?\\s*${NUM_TOKEN_SRC}\\s+(?:batches?|slices?|pages?)(?:\\s+of\\s+(?:(?:search|matching|catalog|listed|visible|journal|recipe|job|result|results|product|article|story|data)\\s+){0,2}(?:results?|entries|records?|items?|rows?|listings?|cards?|posts?|stories|papers?|repos?|repositories|packages?|crates?|questions?|books?|quests?|missions?|specifications?|places?|listings?|series|videos?|documents?|publications?|journals?|articles?|movies?|shows?|courses?|postings?|tutorials?|parks?|recipes?|reports?|records?|ebooks?|audiobooks?|objects?|artworks?|works?|events?|releases?))?(?:\\s+if\\s+paginated)?\\b`,
  "giu"
);

const BATCH_PAGES_OF_PREFIX_RE = new RegExp(
  `\\b(?:(?:go|step|walk|browse|traverse|read|scan|paginate|iterate|loop|look|check|cycle|page)\\s+through|across|from|over|for|through|on|in)\\s+(?:the\\s+)?(?:first|next|those|these|up\\s+to|at\\s+most|last|only\\s+(?:the\\s+)?first)?\\s*${NUM_TOKEN_SRC}\\s+(?:batches?|slices?|pages?)\\s+of\\s+([A-Za-z0-9][A-Za-z0-9_-]*(?:\\s+[A-Za-z0-9][A-Za-z0-9_-]*){0,2})\\s+([a-zA-Z][a-zA-Z0-9_-]{2,24})\\b`,
  "giu"
);

const BATCH_QUALIFIER_FORBIDDEN_WORDS = new Set([
  "that", "which", "who", "whose", "where", "when", "with", "without", "excluding",
  "under", "over", "above", "below", "at", "least", "most", "more", "less", "not",
  "no", "never", "and", "or", "if", "email", "send", "delete", "publish", "buy",
  "purchase", "compare", "compute", "calculate"
]);

const SINGLE_CURRENT_BATCH_RE =
  /\b(?:from|on|in)\s+(?:the\s+)?(?:current|first|only\s+the\s+first)\s+(?:batch|slice|page)(?:\s+of\s+(?:search\s+)?(?:results?|entries|records?|items?|rows?|listings?|cards?|products?|posts?|stories|papers?|packages?))?\b|\bonly\s+(?:the\s+)?first\s+(?:batch|slice|page)\b|\(?\s*(?:(?:from|on|in)\s+)?(?:page|batch|slice)\s+1(?:\s+of\s+(?:search\s+)?(?:results?|entries|records?|items?|rows?|listings?|cards?|products?|posts?|stories|papers?|packages?))?\s*\)?/giu;

const UNBOUNDED_BATCH_RE =
  /\b(?:(?:(?:go|step|walk|browse|traverse|read|scan|paginate|iterate|loop|look|check|cycle|page)\s+through|across|from|over|for|through|on|in)\s+)?(?:all|every|each|multiple|several|remaining|subsequent)\s+(?:the\s+)?(?:batches?|slices?|pages?)(?:\s+of\s+(?:search\s+)?(?:results?|entries|records?|items?|rows?|listings?|cards?|posts?|stories|papers?|repos?|repositories|packages?|crates?|questions?|books?|quests?|missions?))?\b|\b(?:across|through|over)\s+(?:batches?|slices?|pages?)\b|\b(?:paginate|paginating|pagination)(?:\s+through(?:\s+(?:all|every|the))?(?:\s+(?:batches?|slices?|pages?|results?))?)?\b|\b(?:(?:follow|click(?:ing)?|press(?:ing)?|activate|activating|use|using|go\s+to)\s+)?(?:the\s+)?next\s+(?:batch|slice|page)\b|\b(?:scroll(?:ing)?\s+(?:for\s+more|to\s+load\s+more|through(?:\s+all)?)|load\s+more|show\s+more)\b/giu;

const UNBOUNDED_BATCH_TEST_RE = new RegExp(UNBOUNDED_BATCH_RE.source, "iu");

const ALL_ITEMS_PAGINATION_RE =
  /\ball\s+(?:the\s+)?(?:(?:available|matching|listed|directory|catalog|table)\s+)?(?:rows?|records?|items?|products?|entries|results?|listings?)\b/iu;

/** Returns true when instruction explicitly requests multi-batch or all-item traversal across batches. */
export function requestsUnboundedBatches(text: string): boolean {
  const lower = text.toLowerCase();
  if (
    lower.includes("page") ||
    lower.includes("batch") ||
    lower.includes("slice") ||
    lower.includes("paginat") ||
    lower.includes("scroll") ||
    lower.includes("load more") ||
    lower.includes("show more")
  ) {
    if (UNBOUNDED_BATCH_TEST_RE.test(text)) return true;
  }
  if (lower.includes("all ")) {
    return ALL_ITEMS_PAGINATION_RE.test(text);
  }
  return false;
}

const RECORD_LIMIT_NOUNS_SRC =
  "(?:results?|items?|rows?|records?|listings?|cards?|tiles?|entries|entry|accounts?|posts?|stories|story|articles?|papers?|missions?|repos?|repositories|repository|packages?|crates?|questions?|books?|methods?|quests?|threads?|topics?|submissions?|links?|projects?|releases?|issues?|offers?|deals?|guides?|products?)";

const NON_ROW_LIMIT_UNITS_LOOKAHEAD =
  "(?!\\s*(?:batches?|slices?|pages?|times?|seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|years?|yrs?|stars?|★|points?|comments?|views?|votes?|upvotes?|answers?|downloads?|installs?|forks?|likes?|replies|%|percent|lvl|levels?|units?|copies|packs?|pieces?|pcs))";

const ROW_LIMIT_RE = new RegExp(
  `\\b(?:(?:limit(?:ed)?\\s+to|up\\s+to|at\\s+most|max(?:imum)?(?:\\s+of)?|top|first)\\s+(\\d+)${NON_ROW_LIMIT_UNITS_LOOKAHEAD}(?:\\s+${RECORD_LIMIT_NOUNS_SRC})?|(?<!\\b(?:at\\s+least|no\\s+less\\s+than|more\\s+than|greater\\s+than|over|above|under|below|less\\s+than|fewer\\s+than|worth|scoring|earning|has|have|having)\\s+|>=\\s*|<=\\s*|>\\s*|<\\s*)(\\d+)\\s+(?:cheapest|highest[- ]rated|most\\s+expensive|best[- ]rated|records?|rows?|listings?|results?|accounts?|posts?|stories|papers?|repos?|repositories|packages?|crates?|questions?|books?|methods?|quests?)(?!\\s+(?:points?|score|scores|lvl|level|levels|hours?|days?|credits?|counts?|stars?|votes?|views?|comments?|answers?|downloads?|editions?|rating|ratings)\\b))\\b`,
  "giu"
);

const DEDUPE_BY_RE =
  /\b(?:deduplicat(?:e|ed)|dedup(?:e|ed)|unique(?:\s+(?:by))?|remove\s+duplicates\s+by)\s+by\s+([a-zA-Z0-9_,\s]+?)(?=\s*(?:,|;|\.|!|\?|\bin\s+(?:page|batch|slice|source|original|list|ranked|display)?\s*order\b|\bwith\b|\bfrom\b|\bwhere\b|\bwhose\b|\bsort(?:ed)?\b|\border(?:ed)?\b|\bexclud(?:e|ing)\b|$))/giu;

const DEDUPE_IN_ORDER_RE =
  /\b(?:deduplicat(?:e|ed)|dedup(?:e|ed)|unique(?:\s+(?:results?|items?|rows?|records?|posts?|stories|entries|cards?))?|no\s+duplicates|without\s+duplicates|remove\s+duplicates)\s+(?:in\s+(?:the\s+)?(?:(?:page|batch|slice|source|original|list|ranked|display|same|result|results|search|default|table|listing|card|record|entry|item|natural|reading|appearance)\s+)?order|preserving\s+order)\b/giu;

const DEDUPE_ONLY_RE =
  /\b(?:deduplicat(?:e|ed)|dedup(?:e|ed)|no\s+duplicates|without\s+duplicates|remove\s+duplicates|unique\s+(?:results?|items?|rows?|records?|posts?|stories|entries|cards?))\b/giu;

const PRESERVE_ORDER_RE =
  /\b(?:in\s+(?:the\s+)?(?:(?:page|batch|slice|source|original|list|ranked|rank|display|same|result|results|search|default|table|listing|card|record|entry|item|natural|reading|appearance|reverse\s+chronological|chronological|alphabetical|reverse)\s+)?order|preserv(?:e|ing)\s+(?:the\s+)?(?:page|batch|slice|source|original|list|ranked|rank|table|result|results)?\s*order|keep(?:ing)?\s+(?:the\s+)?original\s+order)\b/giu;

const CHEAPEST_RE = /\b(?:cheapest|lowest[- ]pric(?:e|ed)|least\s+expensive|most\s+affordable|lowest\s+cost)\b/giu;
const MOST_EXPENSIVE_RE = /\b(?:most\s+expensive|highest[- ]pric(?:e|ed)|priciest)\b/giu;
const HIGHEST_RATED_RE = /\b(?:highest[- ]rated|best[- ]rated|top[- ]rated|best[- ]reviewed|highest\s+rating)\b/giu;
const LOWEST_RATED_RE = /\b(?:lowest[- ]rated|worst[- ]rated|lowest\s+rating)\b/giu;

const SORT_TARGET_NOUN_SRC =
  "(?:the\\s+)?(?:[a-zA-Z]+\\s+)?(?:results?|items?|products?|rows?|records?|entries|cards?|listings?|posts?|stories|papers?|packages?|crates?|questions?|books?|quests?|repos?|repositories|them|list)";

const OPT_SORT_TAIL_SRC =
  "(?:\\s*\\(\\s*or\\s+[^()]{1,36}\\)|\\s+or\\s+[A-Za-z][A-Za-z0-9\\s]{0,28}(?:\\s*\\([^()]{1,28}\\))?)?(?:\\s+if\\s+(?:a|the)\\s+(?:sort\\s+)?control\\s+is\\s+(?:available|present))?";

const SORT_DIR_ONLY_RE = new RegExp(
  `\\b(?:sort(?:ed)?|order(?:ed)?)\\s+(?:${SORT_TARGET_NOUN_SRC}\\s+)?by\\s+(${SHARED_SORT_DIR_SRC})${OPT_SORT_TAIL_SRC}`,
  "giu"
);

const SORT_WITH_PAREN_DIR_RE = new RegExp(
  `\\b(?:sort(?:ed)?|order(?:ed)?)\\s+(?:${SORT_TARGET_NOUN_SRC}\\s+)?(?:by\\s+)?((?!by\\s+)[a-zA-Z][a-zA-Z0-9_+&/ -]{0,36}?)\\s*\\(\\s*(${SHARED_SORT_DIR_SRC})\\s*\\)${OPT_SORT_TAIL_SRC}`,
  "giu"
);

const SORT_WITH_INLINE_DIR_RE = new RegExp(
  `\\b(?:sort(?:ed)?|order(?:ed)?)\\s+(?:${SORT_TARGET_NOUN_SRC}\\s+)?(?:by\\s+)?((?!by\\s+)[a-zA-Z][a-zA-Z0-9_+&/ -]{0,36}?)\\s*(?:,|:)?\\s+(?:from\\s+)?(${SHARED_SORT_DIR_SRC})${OPT_SORT_TAIL_SRC}`,
  "giu"
);

const SORT_FIELD_ONLY_RE = new RegExp(
  `\\b(?:sort(?:ed)?|order(?:ed)?)\\s+(?:${SORT_TARGET_NOUN_SRC}\\s+)?by\\s+([a-zA-Z][a-zA-Z0-9_]{0,32}(?:\\s+(?!and\\b|or\\b|then\\b|from\\b|with\\b|where\\b|whose\\b|in\\b|to\\b|for\\b|that\\b|only\\b|return\\b|give\\b|provide\\b|extract\\b|list\\b|collect\\b|limit\\b|top\\b|first\\b|up\\b|at\\b|if\\b|dedup|exclud|go\\b)[a-zA-Z0-9_]{0,24}){0,2})${OPT_SORT_TAIL_SRC}`,
  "giu"
);

const EXPLICIT_FIELDS_PREFIX_RE =
  /\b(?:as\s+a\s+(?:table|list|grid)\s+with\s+columns?|with\s+(?:the\s+)?columns?|columns?\s+of\s+data\s+(?:on|for|about)\s+[^:;\n.]{1,40}:|(?:provide|give|return|extract|include|show|output)\s+(?:the\s+)?columns?(?!\s+of\s+data):?|columns?:|with\s+(?:the\s+)?fields?|fields?:|(?:returning|extracting|collecting|capturing|including|listing|outputting|reporting|with)\s+(?:each|every)\s+[a-zA-Z][a-zA-Z0-9_-]{0,28}['’]s|including|containing|capturing|extracting)\s+/giu;

const VAGUE_COLUMNS_ON_RE =
  /\b(?:provide|give|return|extract|include|show|output)\s+columns?\s+(?:of\s+data\s+)?(?:on|for|about)\s+[^:;\n.,]+/giu;

const FIELD_LIST_STOP_RE =
  /(?:\.|!|\?|;|\(\s*(?:clicking|stopping)|(?:\b(?:deduplicat(?:e|ed)|dedup(?:e|ed)|unique|preserving\s+order|in\s+(?:(?:page|batch|slice|source|original|list|ranked|display|result|results|chronological|alphabetical|reverse)\s+)?order|sort(?:ed)?\s+by|order(?:ed)?\s+by|filter(?:ed)?|where|whose|from\s+(?:the\s+)?(?:first|next|those|up\s+to)|across\s+(?:the\s+)?(?:first|\d+)|up\s+to\s+\d+|at\s+most\s+\d+|clicking|stopping\s+after|limit(?:ed)?\s+to|keeping|worth|having|only\s+(?:keep|include|return)|exclud(?:e|ing)|without\s+(?:duplicates|placing|deleting|submitting|publishing)|and\s+(?:flag|triage|sort|filter|save|export|send|open|dedup|deduplicat|keep|exclud|return|limit|preserv|email|compare|compute|calculate))\b))/iu;

const INLINE_OPTIONAL_MARKER_RE =
  /\s*(?:\(\s*(?:optional|(?:if|when|where)\s+(?:shown|present|available|listed|displayed|visible|any))\s*\)|\b(?:if|when|where)\s+(?:shown|present|available|listed|displayed|visible|any)\b)\s*$/iu;

const SOURCE_HINT_RE =
  /\b(?:find|locate|read|use|from|in|look\s+at)\s+(?:the\s+)?(?:(?:'([^']+)'|"([^"]+)")\s+(?:table|grid|list|section)|(?:[a-zA-Z0-9-]+\s+){0,2}(?:table|grid|list|section)\s+(?:of|for|about|titled|named|called)\s+(?:"([^"]+)"|'([^']+)'|([a-zA-Z0-9][a-zA-Z0-9\s-]{1,48}?)))(?=\s*(?:,|;|\.|!|\?|\band\b|\bthen\b|\bwith\b|\bwhere\b|\bwhose\b|\breturning\b|\breturn\b|\bgive\b|\bprovide\b|\bextract\b|$))/giu;

const FROM_SOURCE_CONTAINER_RE =
  /\bfrom\s+(?:the|this|that)\s+([a-zA-Z0-9][a-zA-Z0-9\s-]{0,36}?\s+(?:(?:table|grid|list|feed|queue|directory|catalog|board|index|stream|collection)\b(?:\s+(?:table|grid|list|feed|queue|directory|catalog|board|index|stream|collection)\b)?))/giu;

const SOURCE_CONTAINER_FORBIDDEN_WORDS = new Set([
  "nav", "navigation", "page", "pages", "batch", "batches", "slice", "slices",
  "first", "last", "next", "those", "these", "and", "or", "as", "with", "without",
  "where", "whose", "that", "which", "email", "send", "delete", "publish"
]);

const PAIRING_HINT_RE =
  /\(\s*(?:combining|pairing|joining|merging|zipping|linking)\s+(?:each|every)\s+([^()]{1,64}?)\s+with\s+(?:its|their|the)\s+(?:matching|corresponding|associated|paired|related)\s+([^()]{1,64}?)\s*\)/giu;

const PAIRING_HINT_FORBIDDEN_RE =
  /(?:@|https?:|[<>=!]|email|send|notify|delete|remove|publish|deploy|submit|buy|purchase|order|compare|compute|calculate|average|sum\b)/iu;

const FIELD_INVALID_WORDS = new Set([
  "and", "or", "the", "a", "an", "of", "in", "on", "to", "for", "with", "that",
  "which", "who", "whose", "where", "when", "if", "at", "least", "most", "more",
  "less", "under", "below", "over", "above", "than", "mentions", "mention",
  "contains", "contain", "includes", "include", "not", "every", "each", "all",
  "email", "send", "compare", "compute", "calculate", "open", "search", "buy",
  "purchase", "delete", "publish", "submit", "only", "filter", "sort", "limit",
  "is", "are", "was", "were", "be", "been", "being", "have", "has", "had",
  "do", "does", "did", "will", "would", "should", "could", "can", "may", "might",
  "must", "it", "its", "they", "them", "this", "these", "those", "from", "by",
  "as", "into", "onto", "about", "because", "before", "after", "also", "then",
  "just", "very", "please"
]);

function parsePositiveCount(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const lower = raw.trim().toLowerCase();
  if (lower === "once") return 1;
  if (lower === "twice") return 2;
  const fromWord = NUMBER_WORDS[lower];
  if (fromWord !== undefined) return fromWord;
  const parsed = Number.parseInt(lower, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function normalizeIdentifier(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/['’]s$/u, "")
    .replace(/[^\w\s-]/gu, " ")
    .replace(/[\s-]+/gu, "_")
    .replace(/^_+|_+$/gu, "");
}

function normalizeColumnIdentifier(raw: string): string {
  const trimmed = raw.trim().replace(/['’]s$/u, "");
  // Preserve explicit single-token camelCase column names (e.g. `launchDate`, `questPoints`).
  if (/^[a-z][a-zA-Z0-9_]*$/u.test(trimmed) && /[A-Z]/u.test(trimmed)) {
    return trimmed;
  }
  return normalizeIdentifier(trimmed);
}

function normalizeSortField(raw: string): string {
  return normalizeIdentifier(raw);
}

function inferSortFieldFromDirection(rawDir: string): string {
  const lower = rawDir.toLowerCase().replace(/\s+/gu, " ").trim();
  if (/(?:newest|oldest|latest|most\s+recent|earliest)/u.test(lower)) return "date";
  if (/(?:highest|lowest)\s+rated/u.test(lower)) return "rating";
  if (/most\s+(?:popular|viewed)|least\s+viewed/u.test(lower)) return "popularity";
  return normalizeSortField(rawDir);
}

const parseSortDirection = parseSortDirectionHint;

function rangesOverlap(a: TextRange, b: TextRange): boolean {
  return a[0] < b[1] && b[0] < a[1];
}

function parseFieldListAt(
  text: string,
  listStart: number
): {
  readonly fields: readonly string[];
  readonly optionalFields: readonly string[];
  readonly endOffset: number;
} | undefined {
  const tail = text.slice(listStart);
  const stopMatch = FIELD_LIST_STOP_RE.exec(tail);
  const rawSlice = stopMatch !== null ? tail.slice(0, stopMatch.index) : tail;
  const trimmedSlice = rawSlice.replace(/[\s,]+$/u, "");
  if (trimmedSlice.trim().length === 0) return undefined;

  const fields: string[] = [];
  const optionalFields: string[] = [];
  const seen = new Set<string>();
  const parts = trimmedSlice.split(/\s*(?:,\s*(?:and\s+)?|,|\s+and\s+)\s*/iu);
  for (const part of parts) {
    const cleanedPart = part.trim();
    if (cleanedPart.length === 0) continue;
    const isOptional = INLINE_OPTIONAL_MARKER_RE.test(cleanedPart);
    const withoutNotes = cleanedPart
      .replace(INLINE_OPTIONAL_MARKER_RE, " ")
      .replace(/\([^)]*\)/gu, " ")
      .replace(/\s+/gu, " ")
      .trim();
    if (withoutNotes.length === 0) continue;
    if (/[<>!=@]/u.test(withoutNotes)) return undefined;
    const words = withoutNotes.toLowerCase().split(/\s+/u);
    if (words.some((w) => FIELD_INVALID_WORDS.has(w))) return undefined;
    const normalized = normalizeColumnIdentifier(withoutNotes);
    if (!/^[a-z][a-zA-Z0-9_]*$/u.test(normalized)) return undefined;
    if (!seen.has(normalized)) {
      seen.add(normalized);
      fields.push(normalized);
      if (isOptional) optionalFields.push(normalized);
    }
  }
  if (fields.length === 0) return undefined;
  return {
    fields,
    optionalFields,
    endOffset: listStart + trimmedSlice.length
  };
}

/**
 * Deterministically parses extraction policy directives (`batchLimit`, `rowLimit`,
 * `dedupeBy`, `preserveOrder`, `sort`, `fields`, `optionalFields`, `sourceHint`)
 * with exact `[start, end]` span tracking so unconsumed clauses fail closed.
 */
export function parseExtractionDirectives(text: string): ParsedExtractionDirectives {
  const consumedRanges: TextRange[] = [];
  const consumedSpans: string[] = [];
  const contradictions: string[] = [];
  const trace: string[] = [];

  const isClaimed = (range: TextRange): boolean =>
    consumedRanges.some((existing) => rangesOverlap(existing, range));

  const claim = (start: number, end: number, spanText?: string): void => {
    consumedRanges.push([start, end]);
    const raw = (spanText ?? text.slice(start, end)).trim();
    if (raw.length > 0) consumedSpans.push(raw);
  };

  const lowerText = text.toLowerCase();
  const hasFrom = lowerText.includes("from ");
  const hasParen = text.includes("(");
  const hasBatchWord =
    lowerText.includes("page") ||
    lowerText.includes("batch") ||
    lowerText.includes("slice") ||
    lowerText.includes("stopping");
  const hasUnboundedBatchWord =
    hasBatchWord ||
    lowerText.includes("paginat") ||
    lowerText.includes("scroll") ||
    lowerText.includes("load more") ||
    lowerText.includes("show more");
  const hasDedupeWord =
    lowerText.includes("dedup") ||
    lowerText.includes("unique") ||
    lowerText.includes("duplicate") ||
    lowerText.includes("order");
  const hasSortWord = lowerText.includes("sort") || lowerText.includes("order");

  // 1. Source hint (e.g. "find the table of crewed Apollo missions", "from the main story list").
  let sourceHint: string | undefined;
  if (hasFrom || lowerText.includes("table") || lowerText.includes("grid") || lowerText.includes("list") || lowerText.includes("section")) {
    for (const match of text.matchAll(SOURCE_HINT_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const hint = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? "").trim();
      if (hint.length === 0) continue;
      sourceHint = hint;
      trace.push(`extract:sourceHint="${hint}"`);
      claim(start, end);
    }
  }
  if (hasFrom) {
    for (const match of text.matchAll(FROM_SOURCE_CONTAINER_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const hint = (match[1] ?? "").trim();
      const hintWords = hint.toLowerCase().split(/\s+/u);
      if (hint.length === 0 || hintWords.slice(0, -1).some((w) => SOURCE_CONTAINER_FORBIDDEN_WORDS.has(w))) continue;
      if (sourceHint === undefined) sourceHint = hint;
      trace.push(`extract:sourceHint="${hint}"`);
      claim(start, end);
    }
  }

  // 1b. Parenthetical row-pairing structural hint (e.g. "(combining each title row with its matching subtext row)").
  if (hasParen) {
    for (const match of text.matchAll(PAIRING_HINT_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const inner = `${match[1] ?? ""} ${match[2] ?? ""}`;
      if (PAIRING_HINT_FORBIDDEN_RE.test(inner)) continue;
      trace.push(`extract:pairing_hint="${inner.trim()}"`);
      claim(start, end);
    }
  }

  const hasDigit = /\d/.test(text);
  const hasFieldCue =
    lowerText.includes("column") ||
    lowerText.includes("field") ||
    lowerText.includes("includ") ||
    lowerText.includes("contain") ||
    lowerText.includes("captur") ||
    lowerText.includes("extract") ||
    lowerText.includes("each ") ||
    lowerText.includes("every ");
  const hasSuperlativeCue =
    lowerText.includes("cheap") ||
    lowerText.includes("low") ||
    lowerText.includes("afford") ||
    lowerText.includes("expens") ||
    lowerText.includes("high") ||
    lowerText.includes("pric") ||
    lowerText.includes("best") ||
    lowerText.includes("top") ||
    lowerText.includes("worst");

  // 2. Explicit column / field lists BEFORE sort/limit so column names like `rating` or `price` stay intact.
  let fields: string[] | undefined;
  const optionalFields: string[] = [];
  if (hasFieldCue) {
    for (const match of text.matchAll(EXPLICIT_FIELDS_PREFIX_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const listStart = start + match[0].length;
      if (isClaimed([start, listStart])) continue;
      const parsedList = parseFieldListAt(text, listStart);
      if (parsedList === undefined) continue;
      fields = [...parsedList.fields];
      for (const opt of parsedList.optionalFields) {
        if (!optionalFields.includes(opt)) optionalFields.push(opt);
      }
      trace.push(`extract:fields=${fields.join(",")}`);
      if (parsedList.optionalFields.length > 0) {
        trace.push(`extract:optionalFields=${parsedList.optionalFields.join(",")}`);
      }
      claim(start, parsedList.endOffset);
      break;
    }
  }

  // Flag unenumerated "provide columns of data on every account owner" phrases so compiler fails closed.
  let hasVagueColumnsPhrase = false;
  if (fields === undefined && lowerText.includes("column")) {
    for (const match of text.matchAll(VAGUE_COLUMNS_ON_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      if (isClaimed([start, start + match[0].length])) continue;
      hasVagueColumnsPhrase = true;
      trace.push("extract:vague_columns_phrase");
    }
  }

  // 3. Batch traversal limit (`first 2 pages`, `clicking More once`, etc.).
  let batchLimit: number | undefined;
  let explicitBatchLimit: number | undefined;
  let advanceBatchLimit: number | undefined;

  if (hasBatchWord) {
  for (const match of text.matchAll(ADVANCE_ONCE_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    const countRaw = match[2] ?? match[1];
    const advances = parsePositiveCount(countRaw);
    if (advances === undefined) continue;
    const impliedBatches = advances + 1;
    const reachBatch = parsePositiveCount(match[3]);
    const stopBatch = parsePositiveCount(match[4]);
    if (reachBatch !== undefined && reachBatch !== impliedBatches) {
      contradictions.push(
        `Conflicting pagination target: advancing ${String(advances)} time(s) implies ${String(impliedBatches)} batches, not ${String(reachBatch)}.`
      );
    }
    if (stopBatch !== undefined && stopBatch !== impliedBatches) {
      contradictions.push(
        `Conflicting pagination stop count: advancing ${String(advances)} time(s) implies ${String(impliedBatches)} batches, not ${String(stopBatch)}.`
      );
    }
    if (advanceBatchLimit !== undefined && advanceBatchLimit !== impliedBatches) {
      contradictions.push(
        `Conflicting pagination advance counts: ${String(advanceBatchLimit)} vs ${String(impliedBatches)} batches.`
      );
    }
    advanceBatchLimit = impliedBatches;
    trace.push(`extract:advanceBatchLimit=${String(impliedBatches)}`);
    claim(start, end);
  }

  for (const match of text.matchAll(STOPPING_AFTER_BATCH_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    const stopBatch = parsePositiveCount(match[1]);
    if (stopBatch === undefined) continue;
    if (explicitBatchLimit !== undefined && explicitBatchLimit !== stopBatch) {
      contradictions.push(
        `Conflicting batch limits: ${String(explicitBatchLimit)} vs stopping after ${String(stopBatch)} batches.`
      );
    }
    explicitBatchLimit = stopBatch;
    trace.push(`extract:stopAfterBatch=${String(stopBatch)}`);
    claim(start, end);
  }

  for (const match of text.matchAll(BATCH_PAGES_OF_PREFIX_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    const parsed = parsePositiveCount(match[1]);
    const qualifierWords = (match[2] ?? "").toLowerCase().split(/\s+/u);
    if (parsed === undefined || qualifierWords.some((w) => BATCH_QUALIFIER_FORBIDDEN_WORDS.has(w))) continue;
    if (explicitBatchLimit !== undefined && explicitBatchLimit !== parsed) {
      contradictions.push(
        `Conflicting batch limits: ${String(explicitBatchLimit)} vs ${String(parsed)} batches.`
      );
    }
    explicitBatchLimit = parsed;
    trace.push(`extract:batchLimit=${String(parsed)}`, `extract:batchScope="${(match[2] ?? "").trim()}"`);
    claim(start, end);
  }

  for (const match of text.matchAll(BATCH_LIMIT_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    const parsed = parsePositiveCount(match[1]);
    if (parsed === undefined) continue;
    if (explicitBatchLimit !== undefined && explicitBatchLimit !== parsed) {
      contradictions.push(
        `Conflicting batch limits: ${String(explicitBatchLimit)} vs ${String(parsed)} batches.`
      );
    }
    explicitBatchLimit = parsed;
    trace.push(`extract:batchLimit=${String(parsed)}`);
    claim(start, end);
  }

  if (explicitBatchLimit === undefined) {
    for (const match of text.matchAll(SINGLE_CURRENT_BATCH_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      explicitBatchLimit = 1;
      trace.push("extract:batchLimit=1");
      claim(start, end);
    }
  }
  }

  if (hasUnboundedBatchWord && explicitBatchLimit === undefined && advanceBatchLimit === undefined) {
    UNBOUNDED_BATCH_RE.lastIndex = 0;
    for (const match of text.matchAll(UNBOUNDED_BATCH_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      trace.push("extract:unboundedBatches=true");
      claim(start, end);
    }
  }

  if (
    explicitBatchLimit !== undefined &&
    advanceBatchLimit !== undefined &&
    explicitBatchLimit !== advanceBatchLimit
  ) {
    contradictions.push(
      `Conflicting batch limit (${String(explicitBatchLimit)}) and advance count implying ${String(advanceBatchLimit)} batches.`
    );
  }
  batchLimit = explicitBatchLimit ?? advanceBatchLimit;

  // 4. Deduplication and order preservation (MUST run before sort/purchase checks).
  let dedupeBy: "all" | readonly string[] | undefined;
  let preserveOrder: boolean | undefined;

  if (hasDedupeWord) {
  for (const match of text.matchAll(DEDUPE_BY_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    const keys = (match[1] ?? "")
      .split(/\s*(?:,|\band\b)\s*/iu)
      .map(normalizeIdentifier)
      .filter((k) => /^[a-z][a-z0-9_]*$/u.test(k));
    if (keys.length === 0) continue;
    dedupeBy = [...new Set(keys)];
    trace.push(`extract:dedupeBy=${dedupeBy.join(",")}`);
    claim(start, end);
  }

  for (const match of text.matchAll(DEDUPE_IN_ORDER_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    if (dedupeBy === undefined) dedupeBy = "all";
    preserveOrder = true;
    trace.push("extract:dedupeBy=all", "extract:preserveOrder=true");
    claim(start, end);
  }

  for (const match of text.matchAll(DEDUPE_ONLY_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    if (dedupeBy === undefined) {
      dedupeBy = "all";
      trace.push("extract:dedupeBy=all");
    }
    claim(start, end);
  }

  for (const match of text.matchAll(PRESERVE_ORDER_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    preserveOrder = true;
    trace.push("extract:preserveOrder=true");
    claim(start, end);
  }
  }

  // 5. Sort directives (`sort by Submission date (newest first)` + superlatives).
  const sortOrders: ExtractionSort[] = [];
  let hasSortClause = false;

  const pushSort = (sortSpec: ExtractionSort, start: number, end: number): void => {
    hasSortClause = true;
    sortOrders.push(sortSpec);
    trace.push(`select:orderBy=${sortSpec.field} ${sortSpec.direction}${sortSpec.applyInEnvironment ? " (env)" : ""}`);
    claim(start, end);
  };

  // Run explicit `sort by ...` BEFORE superlatives so "sort the results by Highest rated"
  // claims the entire clause instead of leaving "sort the results by" unconsumed.
  if (hasSortWord) {
  for (const match of text.matchAll(SORT_DIR_ONLY_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end]) || match[1] === undefined) continue;
    pushSort({ field: inferSortFieldFromDirection(match[1]), direction: parseSortDirection(match[1]), applyInEnvironment: true }, start, end);
  }

  for (const match of text.matchAll(SORT_WITH_PAREN_DIR_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    const fieldRaw = match[1];
    const dirRaw = match[2];
    if (fieldRaw === undefined || dirRaw === undefined || /(?:^|\s)by$/iu.test(fieldRaw.trim())) continue;
    const field = normalizeSortField(fieldRaw);
    if (!/^[a-z][a-z0-9_]*$/u.test(field)) continue;
    pushSort({ field, direction: parseSortDirection(dirRaw), applyInEnvironment: true }, start, end);
  }

  for (const match of text.matchAll(SORT_WITH_INLINE_DIR_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    const fieldRaw = match[1];
    const dirRaw = match[2];
    if (fieldRaw === undefined || dirRaw === undefined || /(?:^|\s)by$/iu.test(fieldRaw.trim())) continue;
    const field = normalizeSortField(fieldRaw);
    if (!/^[a-z][a-z0-9_]*$/u.test(field)) continue;
    pushSort({ field, direction: parseSortDirection(dirRaw), applyInEnvironment: true }, start, end);
  }

  if (sortOrders.length === 0) {
    for (const match of text.matchAll(SORT_FIELD_ONLY_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const fieldRaw = match[1];
      if (fieldRaw === undefined) continue;
      const field = normalizeSortField(fieldRaw);
      if (!/^[a-z][a-z0-9_]*$/u.test(field)) continue;
      pushSort({ field, direction: "asc", applyInEnvironment: true }, start, end);
    }
  }
  }

  if (hasSuperlativeCue) {
    for (const [pattern, field, direction] of [
      [CHEAPEST_RE, "price", "asc"],
      [MOST_EXPENSIVE_RE, "price", "desc"],
      [HIGHEST_RATED_RE, "rating", "desc"],
      [LOWEST_RATED_RE, "rating", "asc"]
    ] as const) {
      for (const match of text.matchAll(pattern)) {
        const start = match.index;
        if (start === undefined) continue;
        const end = start + match[0].length;
        if (isClaimed([start, end])) continue;
        pushSort({ field, direction }, start, end);
      }
    }
  }

  for (let i = 0; i < sortOrders.length; i += 1) {
    const left = sortOrders[i]!;
    for (let j = i + 1; j < sortOrders.length; j += 1) {
      const right = sortOrders[j]!;
      if (left.field === right.field && left.direction !== right.direction) {
        contradictions.push(
          `Conflicting sort direction for "${left.field}": ${left.direction} vs ${right.direction}.`
        );
      }
    }
  }

  // 6. Row limit (`top 200 results`, `first 10 questions`, etc.), never matching batch/metric counts.
  let rowLimit: number | undefined;
  if (hasDigit) {
    for (const match of text.matchAll(ROW_LIMIT_RE)) {
      const start = match.index;
      if (start === undefined) continue;
      const end = start + match[0].length;
      if (isClaimed([start, end])) continue;
      const parsed = parsePositiveCount(match[1] ?? match[2]);
      if (parsed === undefined) continue;
      // Claim only the numeric limit prefix if followed by a noun that another rule needs (e.g. "top 5 cheapest").
      if (rowLimit === undefined) {
        rowLimit = parsed;
        trace.push(`select:limit=${String(parsed)}`);
      }
      claim(start, end);
    }
  }

  const primarySort = sortOrders[0];
  const select: GoalSelection | undefined =
    primarySort !== undefined || rowLimit !== undefined
      ? {
          targetVar: "item",
          ...(primarySort !== undefined
            ? { orderBy: primarySort.field, direction: primarySort.direction }
            : {}),
          ...(rowLimit !== undefined ? { limit: rowLimit } : {})
        }
      : undefined;

  return {
    ...(batchLimit !== undefined ? { batchLimit } : {}),
    ...(rowLimit !== undefined ? { rowLimit } : {}),
    ...(dedupeBy !== undefined ? { dedupeBy } : {}),
    ...(preserveOrder !== undefined ? { preserveOrder } : {}),
    ...(fields !== undefined ? { fields } : {}),
    ...(optionalFields.length > 0 ? { optionalFields } : {}),
    ...(primarySort !== undefined ? { sort: primarySort } : {}),
    sortOrders,
    ...(select !== undefined ? { select } : {}),
    ...(sourceHint !== undefined ? { sourceHint } : {}),
    hasSortClause,
    hasVagueColumnsPhrase,
    consumedRanges,
    consumedSpans,
    contradictions,
    trace
  };
}

/** Builds a schema-valid `ExtractionPolicy` from parsed extraction directives when any policy field is present. */
export function buildExtractionPolicy(
  directives: Pick<
    ParsedExtractionDirectives,
    | "batchLimit"
    | "rowLimit"
    | "dedupeBy"
    | "preserveOrder"
    | "optionalFields"
    | "sourceHint"
    | "sort"
  >
): ExtractionPolicy | undefined {
  const policy: {
    batchLimit?: number;
    rowLimit?: number;
    dedupeBy?: "all" | string[];
    preserveOrder?: boolean;
    optionalFields?: string[];
    sourceHint?: string;
    sort?: ExtractionSort;
  } = {};
  if (directives.batchLimit !== undefined) policy.batchLimit = directives.batchLimit;
  if (directives.rowLimit !== undefined) policy.rowLimit = directives.rowLimit;
  if (directives.dedupeBy !== undefined) {
    policy.dedupeBy = directives.dedupeBy === "all" ? "all" : [...directives.dedupeBy];
  }
  if (directives.preserveOrder !== undefined) policy.preserveOrder = directives.preserveOrder;
  if (directives.optionalFields !== undefined && directives.optionalFields.length > 0) {
    policy.optionalFields = [...directives.optionalFields];
  }
  if (directives.sourceHint !== undefined) policy.sourceHint = directives.sourceHint;
  if (directives.sort !== undefined) policy.sort = { ...directives.sort };
  return Object.keys(policy).length > 0 ? policy : undefined;
}
