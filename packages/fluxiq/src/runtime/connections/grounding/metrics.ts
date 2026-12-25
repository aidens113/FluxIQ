import type { DurationTextSpan } from "./duration.ts";
import { lemmatizeToken } from "./normalize.ts";

export type MagnitudeSuffix = "k" | "m" | "b" | "t";

export interface ParsedAbbreviatedNumberValue {
  readonly value: number;
  readonly suffix: MagnitudeSuffix;
  readonly raw: string;
}

export interface ParsedMetricValue {
  readonly value: number;
  readonly unit: string;
  readonly form: "suffix" | "prefix";
  readonly raw: string;
}

const MAGNITUDE_MULTIPLIERS: Readonly<Record<MagnitudeSuffix, number>> = {
  k: 1_000,
  m: 1_000_000,
  b: 1_000_000_000,
  t: 1_000_000_000_000
};

const FORMATTED_NUMBER_SOURCE = "(\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)";
const ABBREVIATED_NUMBER_PATTERN = new RegExp(
  `(?<![\\w.,-])${FORMATTED_NUMBER_SOURCE}([kKmMbBtT])(?![a-zA-Z0-9])`,
  "g"
);
const SUFFIX_METRIC_PATTERN = new RegExp(
  `(?<![\\w.,/$€£¥-])${FORMATTED_NUMBER_SOURCE}([kKmMbBtT])?\\+?\\s+([a-zA-Z][a-zA-Z0-9_-]{1,28})(?![a-zA-Z0-9_-]|\\s*[:=#])`,
  "g"
);
const PREFIX_SEP_METRIC_PATTERN = new RegExp(
  `(?<![\\w.-])([a-zA-Z][a-zA-Z0-9_-]{0,24})\\s*[:=#]\\s*${FORMATTED_NUMBER_SOURCE}([kKmMbBtT])?(?![a-zA-Z0-9_:/%-]|\\.\\d)`,
  "g"
);
const PREFIX_SPACE_METRIC_PATTERN = new RegExp(
  `(?<![\\w.-])([a-zA-Z][a-zA-Z_]{1,24})\\s+#?${FORMATTED_NUMBER_SOURCE}([kKmMbBtT])?(?![a-zA-Z0-9_:/%-]|\\.\\d)`,
  "g"
);
const PRECEDED_BY_DURATION_PATTERN = /\d+(?:\.\d+)?[wdhs]\s*$/i;
const FOLLOWED_BY_AGO_PATTERN = /^\s*ago\b/i;

const METRIC_STOP_WORDS = new Set<string>([
  "a", "an", "the", "and", "or", "but", "nor", "yet", "so",
  "of", "in", "on", "at", "to", "for", "with", "by", "from", "as", "into", "onto", "over", "under", "via", "per",
  "about", "above", "after", "before", "between", "during", "since", "through", "toward", "towards", "until", "within", "without", "around", "near", "against",
  "is", "are", "was", "were", "be", "been", "being", "am", "do", "does", "did", "have", "has", "had", "can", "could", "will", "would", "shall", "should", "may", "might", "must",
  "it", "its", "this", "that", "these", "those", "he", "she", "they", "them", "we", "us", "you", "your", "my", "our", "their", "his", "her", "who", "whom", "which", "what", "when", "where", "why", "how",
  "no", "not", "if", "then", "else", "than", "also", "just", "only", "even", "still", "very", "too", "more", "less", "most", "least", "all", "any", "some", "each", "every", "both", "either", "neither", "other", "such", "own",
  "off", "out", "up", "down", "ago", "now", "here", "there", "left", "remaining", "free", "extra", "percent", "pct", "today", "yesterday", "tomorrow", "pm",
  "jan", "january", "feb", "february", "mar", "march", "apr", "april", "jun", "june", "jul", "july", "aug", "august", "sep", "sept", "september", "oct", "october", "nov", "november", "dec", "december",
  "mon", "monday", "tue", "tues", "tuesday", "wed", "wednesday", "thu", "thur", "thurs", "thursday", "fri", "friday", "sat", "saturday", "sun", "sunday",
  "sec", "secs", "second", "seconds", "min", "mins", "minute", "minutes", "hr", "hrs", "hour", "hours", "day", "days", "wk", "wks", "week", "weeks", "mo", "mos", "month", "months", "yr", "yrs", "year", "years",
  "usd", "eur", "gbp", "cad", "aud", "jpy", "chf", "nzd", "inr",
  "st", "nd", "rd", "th", "x", "vs", "etc", "ie", "eg", "alt", "iso", "due", "meet", "rated", "updated", "published", "shipped", "created", "modified", "valid", "invalid", "leap", "cutoff", "alarm", "midnight", "noon", "exact", "save", "add", "get", "set", "run", "go", "buy", "pay", "see", "use", "show", "open", "close", "found"
]);

function overlapsAny(start: number, end: number, spans: readonly DurationTextSpan[]): boolean {
  return spans.some((span) => start < span.end && end > span.start);
}

/** Parses a formatted numeric string with optional commas and magnitude suffix (`k`/`m`/`b`/`t`). */
export function parseFormattedNumber(rawNumber: string, suffix?: string): number {
  const base = Number(rawNumber.replace(/,/g, ""));
  if (!Number.isFinite(base)) return Number.NaN;
  if (suffix === undefined || suffix.length === 0) return base;
  const multiplier = MAGNITUDE_MULTIPLIERS[suffix.toLowerCase() as MagnitudeSuffix];
  if (multiplier === undefined) return base;
  const scaled = base * multiplier;
  const rounded = Math.round(scaled);
  return Math.abs(scaled - rounded) < 1e-6 ? rounded : Number(scaled.toPrecision(12));
}

function normalizeMetricUnit(rawUnit: string, extraExcludedUnits: ReadonlySet<string>): string | undefined {
  const lower = rawUnit.toLowerCase();
  if (lower.length === 0 || METRIC_STOP_WORDS.has(lower) || extraExcludedUnits.has(lower)) {
    return undefined;
  }
  const lemma = lemmatizeToken(lower);
  if (lemma.length === 0 || METRIC_STOP_WORDS.has(lemma) || extraExcludedUnits.has(lemma)) {
    return undefined;
  }
  return lemma;
}

/**
 * Extracts abbreviated magnitude numbers (`12.4k`, `1.2M`, `3.5B`, `2T`) while avoiding
 * duration/relative-time collisions such as `3d 4h 22m` or `15m ago`.
 */
export function extractAbbreviatedNumbers(
  text: string,
  excludedRanges: readonly DurationTextSpan[] = []
): readonly ParsedAbbreviatedNumberValue[] {
  const results: ParsedAbbreviatedNumberValue[] = [];
  for (const match of text.matchAll(ABBREVIATED_NUMBER_PATTERN)) {
    const raw = match[0];
    const numRaw = match[1];
    const suffixRaw = match[2];
    const index = match.index;
    if (numRaw === undefined || suffixRaw === undefined || index === undefined) continue;
    const end = index + raw.length;
    if (overlapsAny(index, end, excludedRanges)) continue;
    if (suffixRaw === "m") {
      if (PRECEDED_BY_DURATION_PATTERN.test(text.slice(0, index))) continue;
      if (FOLLOWED_BY_AGO_PATTERN.test(text.slice(end))) continue;
    }
    const suffix = suffixRaw.toLowerCase() as MagnitudeSuffix;
    const value = parseFormattedNumber(numRaw, suffix);
    if (!Number.isFinite(value)) continue;
    results.push({ value, suffix, raw });
  }
  return results;
}

/**
 * Extracts general labeled metrics in both suffix (`234 comments`, `1,234 stars`, `12.4k views`)
 * and prefix (`lvl 75`, `level 99`, `rank 4`, `score: 88`) forms, excluding stop words and
 * any ranges already claimed by currencies, ratings, percents, dates, times, durations, or relative times.
 */
export function extractMetrics(
  text: string,
  options: {
    readonly excludedRanges?: readonly DurationTextSpan[];
    readonly currencyCodes?: readonly string[];
  } = {}
): readonly ParsedMetricValue[] {
  const matched: Array<{ readonly start: number; readonly end: number; readonly value: ParsedMetricValue }> = [];
  const excludedRanges = options.excludedRanges ?? [];
  const extraExcludedUnits = new Set<string>(
    (options.currencyCodes ?? []).map((code) => code.toLowerCase())
  );

  const isClaimed = (start: number, end: number): boolean =>
    overlapsAny(start, end, excludedRanges) || overlapsAny(start, end, matched);

  for (const match of text.matchAll(PREFIX_SEP_METRIC_PATTERN)) {
    const raw = match[0];
    const labelRaw = match[1];
    const numRaw = match[2];
    const suffixRaw = match[3];
    const index = match.index;
    if (labelRaw === undefined || numRaw === undefined || index === undefined) continue;
    const end = index + raw.length;
    if (isClaimed(index, end)) continue;
    const unit = normalizeMetricUnit(labelRaw, extraExcludedUnits);
    if (unit === undefined) continue;
    const value = parseFormattedNumber(numRaw, suffixRaw);
    if (!Number.isFinite(value)) continue;
    matched.push({ start: index, end, value: { value, unit, form: "prefix", raw } });
  }

  for (const match of text.matchAll(SUFFIX_METRIC_PATTERN)) {
    const raw = match[0];
    const numRaw = match[1];
    const suffixRaw = match[2];
    const unitRaw = match[3];
    const index = match.index;
    if (numRaw === undefined || unitRaw === undefined || index === undefined) continue;
    const end = index + raw.length;
    if (isClaimed(index, end)) continue;
    const unit = normalizeMetricUnit(unitRaw, extraExcludedUnits);
    if (unit === undefined) continue;
    const value = parseFormattedNumber(numRaw, suffixRaw);
    if (!Number.isFinite(value)) continue;
    matched.push({ start: index, end, value: { value, unit, form: "suffix", raw } });
  }

  for (const match of text.matchAll(PREFIX_SPACE_METRIC_PATTERN)) {
    const raw = match[0];
    const labelRaw = match[1];
    const numRaw = match[2];
    const suffixRaw = match[3];
    const index = match.index;
    if (labelRaw === undefined || numRaw === undefined || index === undefined) continue;
    const end = index + raw.length;
    if (isClaimed(index, end)) continue;
    const unit = normalizeMetricUnit(labelRaw, extraExcludedUnits);
    if (unit === undefined) continue;
    const value = parseFormattedNumber(numRaw, suffixRaw);
    if (!Number.isFinite(value)) continue;
    matched.push({ start: index, end, value: { value, unit, form: "prefix", raw } });
  }

  matched.sort((left, right) => left.start - right.start);
  return matched.map((entry) => entry.value);
}
