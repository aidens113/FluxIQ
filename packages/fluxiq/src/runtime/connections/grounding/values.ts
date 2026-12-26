import { extractDurationSpans, type DurationTextSpan, type ParsedDurationValue } from "./duration.ts";
import {
  extractAbbreviatedNumbers,
  extractMetrics,
  parseFormattedNumber,
  type ParsedAbbreviatedNumberValue,
  type ParsedMetricValue
} from "./metrics.ts";
import { lemmatizeToken } from "./normalize.ts";
import { extractRelativeTimeSpans, type ParsedRelativeTimeValue } from "./relative-time.ts";
import {
  extractDates,
  extractIsoDates,
  extractIsoDateTimes,
  extractTimes,
  type ExtractDatesOptions,
  type ParsedDateValue,
  type ParsedTimeValue
} from "./temporal.ts";

export {
  extractDates,
  extractIsoDates,
  extractTimes,
  type ExtractDatesOptions,
  type ParsedDateValue,
  type ParsedTimeValue
};

export interface ParsedCurrencyValue {
  readonly amount: number;
  readonly currency: string;
  readonly raw: string;
}

export interface ParsedRatingValue {
  readonly value: number;
  readonly scale: number;
  readonly raw: string;
}

export interface ParsedPercentValue {
  readonly value: number;
  readonly raw: string;
}

export interface ParsedCountValue {
  readonly value: number;
  readonly unit: string;
  readonly raw: string;
}

export type TypedValue =
  | ({ readonly kind: "currency" } & ParsedCurrencyValue)
  | ({ readonly kind: "rating" } & ParsedRatingValue)
  | ({ readonly kind: "percent" } & ParsedPercentValue)
  | ({ readonly kind: "count" } & ParsedCountValue)
  | ({ readonly kind: "metric" } & ParsedMetricValue)
  | ({ readonly kind: "abbreviated_number" } & ParsedAbbreviatedNumberValue)
  | ({ readonly kind: "duration" } & ParsedDurationValue)
  | ({ readonly kind: "relative_time" } & ParsedRelativeTimeValue)
  | ({ readonly kind: "date" } & ParsedDateValue)
  | ({ readonly kind: "time" } & ParsedTimeValue)
  | { readonly kind: "datetime"; readonly isoDateTime: string; readonly raw: string }
  | { readonly kind: "file_extension"; readonly extension: string; readonly raw: string };

export interface ExtractedValues {
  readonly currencies: readonly ParsedCurrencyValue[];
  readonly ratings: readonly ParsedRatingValue[];
  readonly percents: readonly ParsedPercentValue[];
  readonly counts: readonly ParsedCountValue[];
  readonly metrics: readonly ParsedMetricValue[];
  readonly abbreviatedNumbers: readonly ParsedAbbreviatedNumberValue[];
  readonly durations: readonly ParsedDurationValue[];
  readonly relativeTimes: readonly ParsedRelativeTimeValue[];
  readonly dates: readonly ParsedDateValue[];
  readonly times: readonly ParsedTimeValue[];
  readonly dateTimes: readonly { readonly isoDateTime: string; readonly raw: string }[];
  readonly fileExtensions: readonly { readonly extension: string; readonly raw: string }[];
  readonly typedValues: readonly TypedValue[];
}

const CURRENCY_SYMBOL_TO_CODE: Readonly<Record<string, string>> = {
  "$": "USD",
  "\u20AC": "EUR",
  "\u00A3": "GBP",
  "\u00A5": "JPY"
};

const CURRENCY_AMOUNT_SOURCE = "(\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)([kKmMbBtT])?(?![a-zA-Z])";
const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/u;
const DIGITS_ONLY_PATTERN = /^\d+$/u;
const SYMBOL_CURRENCY_PATTERN = /([$€£¥])\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)([kKmMbBtT])?(?![a-zA-Z])/g;

const FRACTION_RATING_PATTERN =
  /(?<![/\d-])(\d+(?:\.\d+)?)\s*(?:\/|out\s+of)\s*(5|10|100)(?:\s*stars?)?(?![/\d%])/gi;
const STAR_RATING_PATTERN = /(?<![\d,-])(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s*(?:stars?|\u2605)\b/gi;
const STAR_UNICODE_RATING_PATTERN = /(?<![\d,-])(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\s*\u2605/g;

const PERCENT_PATTERN = /(?<![\w])(-?\d+(?:\.\d+)?)\s*(?:%|percent\b|pct\b)/gi;

const LABEL_COUNT_PATTERN =
  /\b(qty|quantity|count|total|available|stock|items|units|results|records|entries)\s*[:=#]\s*(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)([kKmMbBtT])?(?![a-zA-Z])/gi;
const LABEL_SPACE_COUNT_PATTERN =
  /\b(qty|quantity|count)\s+(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)([kKmMbBtT])?(?![a-zA-Z])/gi;
const UNIT_COUNT_PATTERN =
  /\b(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)([kKmMbBtT])?\s+(?:(items?|units?|pieces?|pcs?|packs?|boxes?|mugs?|cups?|bottles?|products?|orders?|entries|entry|records?|results?|matches?|reviews?|messages?|alerts?|tasks?|tickets?|cases?|flags?|rows?|batches?|comments?|points?|views?|answers?|upvotes?|votes?|likes?|replies|downloads?|installs?|forks?|issues?|watchers?|followers?|subscribers?|stars?|left|remaining)\b|(\u2605))/gi;

const FILE_EXTENSION_PATTERN = /(?<![\w.])([\w-]+)\.([a-z0-9]{1,10})\b/giu;
const DEFAULT_CURRENCY_CODES = ["USD", "EUR", "GBP", "CAD", "AUD", "JPY", "CHF", "NZD", "INR"] as const;
const DEFAULT_CURRENCY_CODE_SET: ReadonlySet<string> = new Set(DEFAULT_CURRENCY_CODES);

const HAS_DIGIT_PATTERN = /\d/;
const HAS_LETTER_PATTERN = /[a-zA-Z]/;
const THREE_ASCII_LETTERS_PATTERN = /[a-zA-Z]{3}/;
const HAS_WHITESPACE_PATTERN = /\s/;
const CURRENCY_SYMBOL_CUE = /[$€£¥]/;
const OUT_OF_CUE_PATTERN = /out\s+of\b/i;
const STAR_CUE_PATTERN = /stars?\b|\u2605/i;
const PERCENT_WORD_CUE_PATTERN = /(?:percent|pct)\b/i;
const COUNT_SEP_CUE_PATTERN = /[:=#]/;
const NO_DIGIT_REL_TIME_CUE = /\b(?:ago|yesterday|tomorrow|now)\b|\bin\s+a/i;
const HAS_REL_TIME_CUE = /\b(?:ago|in|yesterday|tomorrow|now)\b/i;
const DURATION_CUE_PATTERN = /\d\s*[wdhms]|:/i;
const ABBR_NUM_CUE_PATTERN = /\d[kmbt]/i;
const MERIDIEM_CUE_PATTERN = /[ap]\.?m\.?/i;

const EMPTY_LIST: readonly never[] = Object.freeze([]);
const EMPTY_EXTRACTED_VALUES: ExtractedValues = Object.freeze({
  currencies: EMPTY_LIST,
  ratings: EMPTY_LIST,
  percents: EMPTY_LIST,
  counts: EMPTY_LIST,
  metrics: EMPTY_LIST,
  abbreviatedNumbers: EMPTY_LIST,
  durations: EMPTY_LIST,
  relativeTimes: EMPTY_LIST,
  dates: EMPTY_LIST,
  times: EMPTY_LIST,
  dateTimes: EMPTY_LIST,
  fileExtensions: EMPTY_LIST,
  typedValues: EMPTY_LIST
});

interface CurrencyCodePatterns {
  readonly prefix: RegExp;
  readonly suffix: RegExp;
}

function compileCurrencyCodePatterns(codeAlternation: string): CurrencyCodePatterns {
  // Consumed strictly via `String.prototype.matchAll`, which leaves `lastIndex` at 0.
  return {
    prefix: new RegExp(`\\b(${codeAlternation})\\s*${CURRENCY_AMOUNT_SOURCE}\\b`, "giu"),
    suffix: new RegExp(`\\b${CURRENCY_AMOUNT_SOURCE}\\s*(${codeAlternation})\\b`, "giu")
  };
}

const DEFAULT_CURRENCY_PATTERNS: CurrencyCodePatterns = compileCurrencyCodePatterns(
  [...DEFAULT_CURRENCY_CODES].sort().join("|")
);
const currencyPatternCache = new Map<string, CurrencyCodePatterns>();

function getCurrencyCodePatterns(knownCurrencyCodes: readonly string[]): CurrencyCodePatterns {
  if (knownCurrencyCodes === DEFAULT_CURRENCY_CODES || knownCurrencyCodes.length === 0) {
    return DEFAULT_CURRENCY_PATTERNS;
  }

  let extraCodes: Set<string> | undefined;
  for (const rawCode of knownCurrencyCodes) {
    const code = rawCode.toUpperCase();
    if (!CURRENCY_CODE_PATTERN.test(code) || DEFAULT_CURRENCY_CODE_SET.has(code)) continue;
    extraCodes ??= new Set(DEFAULT_CURRENCY_CODES);
    extraCodes.add(code);
  }
  if (extraCodes === undefined) {
    return DEFAULT_CURRENCY_PATTERNS;
  }

  const codeAlternation = [...extraCodes].sort().join("|");
  const cached = currencyPatternCache.get(codeAlternation);
  if (cached !== undefined) {
    return cached;
  }

  const compiled = compileCurrencyCodePatterns(codeAlternation);
  currencyPatternCache.set(codeAlternation, compiled);
  return compiled;
}

const STANDARD_STAR_SCALE = Number("5");

function parseNumericLiteral(rawNumber: string, suffix?: string): number {
  return parseFormattedNumber(rawNumber, suffix);
}

function collectRawSpans(
  text: string,
  items: readonly { readonly raw: string }[]
): DurationTextSpan[] {
  const spans: DurationTextSpan[] = [];
  let cursor = 0;
  for (const item of items) {
    if (item.raw.length === 0) continue;
    const foundAt = text.indexOf(item.raw, cursor);
    if (foundAt >= 0) {
      spans.push({ start: foundAt, end: foundAt + item.raw.length });
      cursor = foundAt + item.raw.length;
      continue;
    }
    const fallbackAt = text.indexOf(item.raw);
    if (fallbackAt >= 0) {
      spans.push({ start: fallbackAt, end: fallbackAt + item.raw.length });
    }
  }
  return spans;
}

/** Extracts currency amounts and ISO currency codes deterministically. */
export function extractCurrencies(
  text: string,
  knownCurrencyCodes: readonly string[] = DEFAULT_CURRENCY_CODES
): readonly ParsedCurrencyValue[] {
  if (!HAS_DIGIT_PATTERN.test(text)) return EMPTY_LIST;
  const hasSymbol = CURRENCY_SYMBOL_CUE.test(text);
  const hasCode = THREE_ASCII_LETTERS_PATTERN.test(text);
  if (!hasSymbol && !hasCode) return EMPTY_LIST;

  const matched: Array<{ readonly start: number; readonly end: number; readonly value: ParsedCurrencyValue }> = [];

  const overlapsExisting = (start: number, end: number): boolean =>
    matched.some((entry) => start < entry.end && end > entry.start);

  const record = (start: number, raw: string, amount: number, currency: string): void => {
    const end = start + raw.length;
    if (!Number.isFinite(amount) || overlapsExisting(start, end)) return;
    matched.push({ start, end, value: { amount, currency, raw } });
  };

  if (hasSymbol) {
    for (const match of text.matchAll(SYMBOL_CURRENCY_PATTERN)) {
      const symbol = match[1];
      const amountRaw = match[2];
      const suffixRaw = match[3];
      const index = match.index;
      if (symbol === undefined || amountRaw === undefined || index === undefined) continue;
      const currency = CURRENCY_SYMBOL_TO_CODE[symbol];
      if (currency === undefined) continue;
      record(index, match[0], parseNumericLiteral(amountRaw, suffixRaw), currency);
    }
  }

  if (hasCode) {
    const { prefix: prefixPattern, suffix: suffixPattern } = getCurrencyCodePatterns(knownCurrencyCodes);

    for (const match of text.matchAll(prefixPattern)) {
      const code = match[1];
      const amountRaw = match[2];
      const suffixRaw = match[3];
      const index = match.index;
      if (code === undefined || amountRaw === undefined || index === undefined) continue;
      record(index, match[0], parseNumericLiteral(amountRaw, suffixRaw), code.toUpperCase());
    }

    for (const match of text.matchAll(suffixPattern)) {
      const amountRaw = match[1];
      const suffixRaw = match[2];
      const code = match[3];
      const index = match.index;
      if (amountRaw === undefined || code === undefined || index === undefined) continue;
      record(index, match[0], parseNumericLiteral(amountRaw, suffixRaw), code.toUpperCase());
    }
  }

  if (matched.length === 0) return EMPTY_LIST;
  matched.sort((left, right) => left.start - right.start);
  return matched.map((entry) => entry.value);
}

/** Extracts numeric ratings and scales (e.g., `4.5/5`, `4.5 stars`, `4 out of 5`). */
export function extractRatings(text: string): readonly ParsedRatingValue[] {
  if (!HAS_DIGIT_PATTERN.test(text)) return EMPTY_LIST;
  const hasFractionCue = text.includes("/") || OUT_OF_CUE_PATTERN.test(text);
  const hasStarCue = STAR_CUE_PATTERN.test(text);
  if (!hasFractionCue && !hasStarCue) return EMPTY_LIST;

  const results: ParsedRatingValue[] = [];
  const coveredRanges: Array<readonly [number, number]> = [];

  const overlapsCovered = (start: number, end: number): boolean =>
    coveredRanges.some(([existingStart, existingEnd]) => start < existingEnd && end > existingStart);

  if (hasFractionCue) {
    for (const match of text.matchAll(FRACTION_RATING_PATTERN)) {
      const valueRaw = match[1];
      const scaleRaw = match[2];
      const index = match.index;
      if (valueRaw === undefined || scaleRaw === undefined || index === undefined) continue;
      const value = Number(valueRaw);
      const scale = Number(scaleRaw);
      if (!Number.isFinite(value) || !Number.isFinite(scale) || value < 0 || value > scale) {
        continue;
      }
      const end = index + match[0].length;
      coveredRanges.push([index, end]);
      results.push({ value, scale, raw: match[0] });
    }
  }

  if (hasStarCue) {
    for (const pattern of [STAR_RATING_PATTERN, STAR_UNICODE_RATING_PATTERN]) {
      for (const match of text.matchAll(pattern)) {
        const valueRaw = match[1];
        const index = match.index;
        if (valueRaw === undefined || index === undefined) continue;
        const end = index + match[0].length;
        if (overlapsCovered(index, end)) continue;
        const value = parseNumericLiteral(valueRaw);
        if (!Number.isFinite(value) || value < 0 || value > STANDARD_STAR_SCALE) continue;
        coveredRanges.push([index, end]);
        results.push({ value, scale: STANDARD_STAR_SCALE, raw: match[0] });
      }
    }
  }

  return results;
}

/** Extracts percentage values (e.g., `25%`, `12.5 percent`). */
export function extractPercents(text: string): readonly ParsedPercentValue[] {
  if (!HAS_DIGIT_PATTERN.test(text)) return EMPTY_LIST;
  if (!text.includes("%") && !PERCENT_WORD_CUE_PATTERN.test(text)) return EMPTY_LIST;

  const results: ParsedPercentValue[] = [];
  for (const match of text.matchAll(PERCENT_PATTERN)) {
    const valueRaw = match[1];
    if (valueRaw === undefined) continue;
    const value = Number(valueRaw);
    if (!Number.isFinite(value)) continue;
    results.push({ value, raw: match[0] });
  }
  return results;
}

/** Extracts labeled or unit-qualified counts (e.g., `Qty: 2`, `3 items`). */
export function extractCounts(text: string): readonly ParsedCountValue[] {
  if (!HAS_DIGIT_PATTERN.test(text)) return EMPTY_LIST;
  const hasSep = COUNT_SEP_CUE_PATTERN.test(text);
  const hasSpace = HAS_WHITESPACE_PATTERN.test(text);
  if (!hasSep && !hasSpace) return EMPTY_LIST;

  const results: ParsedCountValue[] = [];
  const coveredRanges: Array<readonly [number, number]> = [];

  const overlapsCovered = (start: number, end: number): boolean =>
    coveredRanges.some(([existingStart, existingEnd]) => start < existingEnd && end > existingStart);

  const pushMatch = (start: number, raw: string, valueRaw: string, rawUnit: string, suffix?: string): void => {
    const end = start + raw.length;
    if (overlapsCovered(start, end)) return;
    const value = parseNumericLiteral(valueRaw, suffix);
    if (!Number.isFinite(value)) return;
    coveredRanges.push([start, end]);
    const normalizedUnit = rawUnit === "\u2605" ? "star" : lemmatizeToken(rawUnit.toLowerCase());
    if (normalizedUnit === "star" && value <= STANDARD_STAR_SCALE) {
      return;
    }
    results.push({ value, unit: normalizedUnit, raw });
  };

  if (hasSep) {
    for (const match of text.matchAll(LABEL_COUNT_PATTERN)) {
      const label = match[1];
      const valueRaw = match[2];
      const suffix = match[3];
      const index = match.index;
      if (label === undefined || valueRaw === undefined || index === undefined) continue;
      pushMatch(index, match[0], valueRaw, label, suffix);
    }
  }

  if (hasSpace) {
    for (const match of text.matchAll(LABEL_SPACE_COUNT_PATTERN)) {
      const label = match[1];
      const valueRaw = match[2];
      const suffix = match[3];
      const index = match.index;
      if (label === undefined || valueRaw === undefined || index === undefined) continue;
      pushMatch(index, match[0], valueRaw, label, suffix);
    }

    for (const match of text.matchAll(UNIT_COUNT_PATTERN)) {
      const valueRaw = match[1];
      const suffix = match[2];
      const unit = match[3] ?? match[4];
      const index = match.index;
      if (valueRaw === undefined || unit === undefined || index === undefined) continue;
      pushMatch(index, match[0], valueRaw, unit, suffix);
    }
  }

  return results;
}

function extractFileExtensions(text: string): readonly { readonly extension: string; readonly raw: string }[] {
  if (!text.includes(".")) return EMPTY_LIST;
  const seen = new Set<string>();
  const results: Array<{ readonly extension: string; readonly raw: string }> = [];
  for (const match of text.matchAll(FILE_EXTENSION_PATTERN)) {
    const base = match[1];
    const extension = match[2]?.toLowerCase();
    if (base === undefined || extension === undefined || DIGITS_ONLY_PATTERN.test(base)) continue;
    if (seen.has(extension)) continue;
    seen.add(extension);
    results.push({ extension, raw: match[0] });
  }
  return results;
}

/** Runs all deterministic typed value and unit extractors over input text. */
export function extractTypedValues(
  text: string,
  options: { readonly currencyCodes?: readonly string[]; readonly referenceYear?: number } = {}
): ExtractedValues {
  if (!HAS_DIGIT_PATTERN.test(text)) {
    const fileExtensions = text.includes(".") ? extractFileExtensions(text) : EMPTY_LIST;
    const relativeTimeSpans = NO_DIGIT_REL_TIME_CUE.test(text)
      ? extractRelativeTimeSpans(text, EMPTY_LIST)
      : EMPTY_LIST;
    if (fileExtensions.length === 0 && relativeTimeSpans.length === 0) {
      return EMPTY_EXTRACTED_VALUES;
    }
    const relativeTimes: ParsedRelativeTimeValue[] = relativeTimeSpans.map(({ deltaSeconds, raw }) => ({
      deltaSeconds,
      raw
    }));
    const typedValues: TypedValue[] = [
      ...relativeTimes.map((entry) => ({ kind: "relative_time" as const, ...entry })),
      ...fileExtensions.map((entry) => ({ kind: "file_extension" as const, ...entry }))
    ];
    return {
      currencies: EMPTY_LIST,
      ratings: EMPTY_LIST,
      percents: EMPTY_LIST,
      counts: EMPTY_LIST,
      metrics: EMPTY_LIST,
      abbreviatedNumbers: EMPTY_LIST,
      durations: EMPTY_LIST,
      relativeTimes,
      dates: EMPTY_LIST,
      times: EMPTY_LIST,
      dateTimes: EMPTY_LIST,
      fileExtensions,
      typedValues
    };
  }

  const currencyCodes = options.currencyCodes ?? DEFAULT_CURRENCY_CODES;
  const currencies = extractCurrencies(text, currencyCodes);
  const ratings = extractRatings(text);
  const percents = extractPercents(text);
  const counts = extractCounts(text);
  const dates = extractDates(text, options.referenceYear !== undefined ? { referenceYear: options.referenceYear } : {});
  const times = extractTimes(text);
  const dateTimes = extractIsoDateTimes(text);
  const fileExtensions = extractFileExtensions(text);

  const needsRelativeTime = HAS_REL_TIME_CUE.test(text);
  const needsDuration = DURATION_CUE_PATTERN.test(text);
  const needsAbbreviated = ABBR_NUM_CUE_PATTERN.test(text);
  const needsMetrics = HAS_LETTER_PATTERN.test(text) || /[\u00B0\u00B5\u03BC\u2126]/u.test(text);

  const nonDurationExclusions: DurationTextSpan[] =
    needsRelativeTime || needsDuration || needsAbbreviated || needsMetrics
      ? [
          ...(dateTimes.length > 0 ? collectRawSpans(text, dateTimes) : EMPTY_LIST),
          ...(dates.length > 0 ? collectRawSpans(text, dates) : EMPTY_LIST),
          ...(times.length > 0
            ? collectRawSpans(text, times.filter((t) => MERIDIEM_CUE_PATTERN.test(t.raw)))
            : EMPTY_LIST),
          ...(currencies.length > 0 ? collectRawSpans(text, currencies) : EMPTY_LIST),
          ...(ratings.length > 0 ? collectRawSpans(text, ratings) : EMPTY_LIST),
          ...(percents.length > 0 ? collectRawSpans(text, percents) : EMPTY_LIST)
        ]
      : [];

  const relativeTimeSpans = needsRelativeTime
    ? extractRelativeTimeSpans(text, nonDurationExclusions)
    : EMPTY_LIST;
  const relativeTimes: ParsedRelativeTimeValue[] =
    relativeTimeSpans.length > 0
      ? relativeTimeSpans.map(({ deltaSeconds, raw }) => ({ deltaSeconds, raw }))
      : [];

  const durationSpans = needsDuration
    ? extractDurationSpans(
        text,
        relativeTimeSpans.length > 0
          ? [...nonDurationExclusions, ...relativeTimeSpans]
          : nonDurationExclusions
      )
    : EMPTY_LIST;
  const durations: ParsedDurationValue[] =
    durationSpans.length > 0
      ? durationSpans.map(({ seconds, raw }) => ({ seconds, raw }))
      : [];

  const allClaimedForMetrics: DurationTextSpan[] =
    needsAbbreviated || needsMetrics
      ? [
          ...nonDurationExclusions,
          ...(times.length > 0 ? collectRawSpans(text, times) : EMPTY_LIST),
          ...relativeTimeSpans,
          ...durationSpans
        ]
      : [];
  const abbreviatedNumbers = needsAbbreviated
    ? extractAbbreviatedNumbers(text, allClaimedForMetrics)
    : EMPTY_LIST;
  const metrics = needsMetrics
    ? extractMetrics(text, { excludedRanges: allClaimedForMetrics, currencyCodes })
    : EMPTY_LIST;

  if (
    currencies.length === 0 &&
    ratings.length === 0 &&
    percents.length === 0 &&
    counts.length === 0 &&
    metrics.length === 0 &&
    abbreviatedNumbers.length === 0 &&
    durations.length === 0 &&
    relativeTimes.length === 0 &&
    dates.length === 0 &&
    times.length === 0 &&
    dateTimes.length === 0 &&
    fileExtensions.length === 0
  ) {
    return EMPTY_EXTRACTED_VALUES;
  }

  const typedValues: TypedValue[] = [
    ...currencies.map((entry) => ({ kind: "currency" as const, ...entry })),
    ...ratings.map((entry) => ({ kind: "rating" as const, ...entry })),
    ...percents.map((entry) => ({ kind: "percent" as const, ...entry })),
    ...counts.map((entry) => ({ kind: "count" as const, ...entry })),
    ...metrics.map((entry) => ({ kind: "metric" as const, ...entry })),
    ...abbreviatedNumbers.map((entry) => ({ kind: "abbreviated_number" as const, ...entry })),
    ...durations.map((entry) => ({ kind: "duration" as const, ...entry })),
    ...relativeTimes.map((entry) => ({ kind: "relative_time" as const, ...entry })),
    ...dates.map((entry) => ({ kind: "date" as const, ...entry })),
    ...times.map((entry) => ({ kind: "time" as const, ...entry })),
    ...dateTimes.map((entry) => ({ kind: "datetime" as const, ...entry })),
    ...fileExtensions.map((entry) => ({ kind: "file_extension" as const, ...entry }))
  ];

  return {
    currencies,
    ratings,
    percents,
    counts,
    metrics,
    abbreviatedNumbers,
    durations,
    relativeTimes,
    dates,
    times,
    dateTimes,
    fileExtensions,
    typedValues
  };
}
