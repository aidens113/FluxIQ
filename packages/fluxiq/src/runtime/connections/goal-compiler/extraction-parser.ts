import type {
  ExtractionPolicy,
  ExtractionSort,
  GoalSelection,
  GoalSelectionDirection
} from "@fluxiq/contracts/connections";
import type { TextRange } from "./clause-splitter.ts";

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

const ADVANCE_ONCE_RE =
  /\(?\s*\b(?:clicking|pressing|activating|following|loading|hitting|using)\s+(?:the\s+)?["']?(?:more|next|older|show\s+more|load\s+more|next\s+page)["']?\s+(once|twice|(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+times?)\b\s*\)?/giu;

const BATCH_LIMIT_RE = new RegExp(
  `\\b(?:(?:across|from|over|for|through|on|in)\\s+)?(?:the\\s+)?(?:first|next|up\\s+to|at\\s+most|last|only\\s+(?:the\\s+)?first)?\\s*${NUM_TOKEN_SRC}\\s+(?:batches?|slices?|pages?)\\b`,
  "giu"
);

const SINGLE_CURRENT_BATCH_RE =
  /\b(?:from|on|in)\s+(?:the\s+)?(?:current|first|only\s+the\s+first)\s+(?:batch|slice|page)\b|\bonly\s+(?:the\s+)?first\s+(?:batch|slice|page)\b/giu;

const RECORD_LIMIT_NOUNS_SRC =
  "(?:results?|items?|rows?|records?|listings?|entries|entry|accounts?|posts?|stories|story|articles?|papers?|missions?|repos?|repositories|repository|packages?|crates?|questions?|books?|methods?|quests?|threads?|topics?|submissions?|links?|projects?|releases?|issues?|offers?|deals?|guides?|products?)";

const NON_ROW_LIMIT_UNITS_LOOKAHEAD =
  "(?!\\s*(?:batches?|slices?|pages?|times?|seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|years?|yrs?|stars?|★|points?|comments?|views?|votes?|upvotes?|answers?|downloads?|installs?|forks?|likes?|replies|%|percent|lvl|levels?|units?|copies|packs?|pieces?|pcs))";

const ROW_LIMIT_RE = new RegExp(
  `\\b(?:(?:limit(?:ed)?\\s+to|up\\s+to|at\\s+most|max(?:imum)?(?:\\s+of)?|top|first)\\s+(\\d+)${NON_ROW_LIMIT_UNITS_LOOKAHEAD}(?:\\s+${RECORD_LIMIT_NOUNS_SRC})?|(\\d+)\\s+(?:cheapest|highest[- ]rated|most\\s+expensive|best[- ]rated|records?|rows?|listings?|results?|accounts?|posts?|stories|papers?|repos?|repositories|packages?|crates?|questions?|books?|methods?|quests?))\\b`,
  "giu"
);

const DEDUPE_BY_RE =
  /\b(?:deduplicat(?:e|ed)|dedup(?:e|ed)|unique(?:\s+(?:by))?|remove\s+duplicates\s+by)\s+by\s+([a-zA-Z0-9_,\s]+?)(?=\s*(?:,|;|\.|!|\?|\bin\s+(?:page|batch|slice|source|original|list|ranked|display)?\s*order\b|\bwith\b|\bfrom\b|\bwhere\b|\bwhose\b|\bsort(?:ed)?\b|\border(?:ed)?\b|\bexclud(?:e|ing)\b|$))/giu;

const DEDUPE_IN_ORDER_RE =
  /\b(?:deduplicat(?:e|ed)|dedup(?:e|ed)|unique(?:\s+(?:results?|items?|rows?|records?|posts?|stories|entries))?|no\s+duplicates|without\s+duplicates|remove\s+duplicates)\s+(?:in\s+(?:(?:page|batch|slice|source|original|list|ranked|display|same)\s+)?order|preserving\s+order)\b/giu;

const DEDUPE_ONLY_RE =
  /\b(?:deduplicat(?:e|ed)|dedup(?:e|ed)|no\s+duplicates|without\s+duplicates|remove\s+duplicates|unique\s+(?:results?|items?|rows?|records?|posts?|stories|entries))\b/giu;

const PRESERVE_ORDER_RE =
  /\b(?:in\s+(?:(?:page|batch|slice|source|original|list|ranked|display|same)\s+)?order|preserv(?:e|ing)\s+(?:the\s+)?(?:page|batch|slice|source|original|list)?\s*order|keep(?:ing)?\s+(?:the\s+)?original\s+order)\b/giu;

const CHEAPEST_RE = /\b(?:cheapest|lowest[- ]pric(?:e|ed)|least\s+expensive|most\s+affordable|lowest\s+cost)\b/giu;
const MOST_EXPENSIVE_RE = /\b(?:most\s+expensive|highest[- ]pric(?:e|ed)|priciest)\b/giu;
const HIGHEST_RATED_RE = /\b(?:highest[- ]rated|best[- ]rated|top[- ]rated|best[- ]reviewed|highest\s+rating)\b/giu;
const LOWEST_RATED_RE = /\b(?:lowest[- ]rated|worst[- ]rated|lowest\s+rating)\b/giu;

const SORT_DIR_SRC =
  "(?:newest\\s+first|oldest\\s+first|latest\\s+first|most\\s+recent\\s+first|earliest\\s+first|highest\\s+first|lowest\\s+first|largest\\s+first|smallest\\s+first|most\\s+first|least\\s+first|longest\\s+first|shortest\\s+first|high\\s+to\\s+low|low\\s+to\\s+high|ascending|descending|asc|desc|newest|oldest|latest|most\\s+recent|earliest|highest|lowest|largest|smallest|a\\s*(?:to|-)\\s*z|z\\s*(?:to|-)\\s*a)";

const SORT_WITH_PAREN_DIR_RE = new RegExp(
  `\\b(?:sort(?:ed)?|order(?:ed)?)\\s+(?:(?:results?|items?|products?|rows?|records?|entries|them|list)\\s+)?(?:by\\s+)?([a-zA-Z][a-zA-Z0-9_ -]{0,36}?)\\s*\\(\\s*(${SORT_DIR_SRC})\\s*\\)`,
  "giu"
);

const SORT_WITH_INLINE_DIR_RE = new RegExp(
  `\\b(?:sort(?:ed)?|order(?:ed)?)\\s+(?:(?:results?|items?|products?|rows?|records?|entries|them|list)\\s+)?(?:by\\s+)?([a-zA-Z][a-zA-Z0-9_ -]{0,36}?)\\s*,?\\s+(?:from\\s+)?(${SORT_DIR_SRC})\\b`,
  "giu"
);

const SORT_FIELD_ONLY_RE =
  /\b(?:sort(?:ed)?|order(?:ed)?)\s+(?:(?:results?|items?|products?|rows?|records?|entries|them|list)\s+)?by\s+([a-zA-Z][a-zA-Z0-9_]{0,32}(?:\s+(?!and\b|then\b|from\b|with\b|where\b|whose\b|in\b|to\b|for\b|that\b|only\b|return\b|give\b|provide\b|extract\b|list\b|collect\b|limit\b|top\b|first\b|up\b|at\b|dedup|exclud)[a-zA-Z0-9_]{0,24}){0,2})\b/giu;

const EXPLICIT_FIELDS_PREFIX_RE =
  /\b(?:as\s+a\s+(?:table|list|grid)\s+with\s+columns?|with\s+(?:the\s+)?columns?|columns?\s+of\s+data\s+(?:on|for|about)\s+[^:;\n.]{1,40}:|(?:provide|give|return|extract|include|show|output)\s+(?:the\s+)?columns?(?!\s+of\s+data):?|columns?:|with\s+(?:the\s+)?fields?|fields?:|including|containing|capturing|extracting)\s+/giu;

const VAGUE_COLUMNS_ON_RE =
  /\b(?:provide|give|return|extract|include|show|output)\s+columns?\s+(?:of\s+data\s+)?(?:on|for|about)\s+[^:;\n.,]+/giu;

const FIELD_LIST_STOP_RE =
  /(?:\.|!|\?|;|\(\s*clicking|\b(?:deduplicat(?:e|ed)|dedup(?:e|ed)|unique|preserving\s+order|in\s+(?:(?:page|batch|slice|source|original|list|ranked|display)\s+)?order|sort(?:ed)?\s+by|order(?:ed)?\s+by|filter(?:ed)?|where|whose|from\s+(?:the\s+)?(?:first|next|up\s+to)|across\s+(?:the\s+)?(?:first|\d+)|up\s+to\s+\d+|at\s+most\s+\d+|clicking|limit(?:ed)?\s+to|keeping\s+only|only\s+(?:keep|include|return)|exclud(?:e|ing)|without\s+(?:duplicates|placing|deleting|submitting|publishing)|and\s+(?:flag|triage|sort|filter|save|export|send|open|dedup|deduplicat|keep|exclud|return|limit|preserv|email|compare|compute|calculate))\b)/iu;

const SOURCE_HINT_RE =
  /\b(?:find|locate|read|use|from|in)\s+(?:the\s+)?(?:table|grid|list|section)\s+(?:of|for|about|titled|named|called)\s+(?:"([^"]+)"|'([^']+)'|([a-zA-Z0-9][a-zA-Z0-9\s-]{1,48}?))(?=\s*(?:,|;|\.|!|\?|\band\b|\bthen\b|\bwith\b|\bwhere\b|\bwhose\b|\breturning\b|\breturn\b|\bgive\b|\bprovide\b|\bextract\b|$))/giu;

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

function normalizeSortField(raw: string): string {
  return normalizeIdentifier(raw);
}

function parseSortDirection(rawDir: string): GoalSelectionDirection {
  const lower = rawDir.toLowerCase().replace(/\s+/gu, " ").trim();
  if (
    lower.includes("high to low") ||
    lower.includes("desc") ||
    lower.includes("largest") ||
    lower.includes("highest") ||
    lower.includes("newest") ||
    lower.includes("latest") ||
    lower.includes("most recent") ||
    lower.includes("longest") ||
    lower === "most first" ||
    lower.startsWith("z")
  ) {
    return "desc";
  }
  return "asc";
}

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
    const isOptional = /\(\s*(?:optional|if\s+present|if\s+available)\s*\)/iu.test(cleanedPart);
    const withoutNotes = cleanedPart.replace(/\([^)]*\)/gu, " ").replace(/\s+/gu, " ").trim();
    if (withoutNotes.length === 0) continue;
    if (/[<>!=@]/u.test(withoutNotes)) return undefined;
    const words = withoutNotes.toLowerCase().split(/\s+/u);
    if (words.some((w) => FIELD_INVALID_WORDS.has(w))) return undefined;
    const normalized = normalizeIdentifier(withoutNotes);
    if (!/^[a-z][a-z0-9_]*$/u.test(normalized)) return undefined;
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

  // 1. Source hint (e.g. "find the table of crewed Apollo missions").
  let sourceHint: string | undefined;
  for (const match of text.matchAll(SOURCE_HINT_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    const hint = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (hint.length === 0) continue;
    sourceHint = hint;
    trace.push(`extract:sourceHint="${hint}"`);
    claim(start, end);
  }

  // 2. Explicit column / field lists BEFORE sort/limit so column names like `rating` or `price` stay intact.
  let fields: string[] | undefined;
  const optionalFields: string[] = [];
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

  // Flag unenumerated "provide columns of data on every account owner" phrases so compiler fails closed.
  let hasVagueColumnsPhrase = false;
  if (fields === undefined) {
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

  for (const match of text.matchAll(ADVANCE_ONCE_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    const countRaw = match[2] ?? match[1];
    const advances = parsePositiveCount(countRaw);
    if (advances === undefined) continue;
    const impliedBatches = advances + 1;
    if (advanceBatchLimit !== undefined && advanceBatchLimit !== impliedBatches) {
      contradictions.push(
        `Conflicting pagination advance counts: ${String(advanceBatchLimit)} vs ${String(impliedBatches)} batches.`
      );
    }
    advanceBatchLimit = impliedBatches;
    trace.push(`extract:advanceBatchLimit=${String(impliedBatches)}`);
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

  // 5. Sort directives (`sort by Submission date (newest first)` + superlatives).
  const sortOrders: ExtractionSort[] = [];
  let hasSortClause = false;

  const pushSort = (sortSpec: ExtractionSort, start: number, end: number): void => {
    hasSortClause = true;
    sortOrders.push(sortSpec);
    trace.push(`select:orderBy=${sortSpec.field} ${sortSpec.direction}${sortSpec.applyInEnvironment ? " (env)" : ""}`);
    claim(start, end);
  };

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

  for (const match of text.matchAll(SORT_WITH_PAREN_DIR_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (isClaimed([start, end])) continue;
    const fieldRaw = match[1];
    const dirRaw = match[2];
    if (fieldRaw === undefined || dirRaw === undefined) continue;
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
    if (fieldRaw === undefined || dirRaw === undefined) continue;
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
