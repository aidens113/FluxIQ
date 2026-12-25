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

export interface ParsedDateValue {
  readonly isoDate: string;
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly raw: string;
}

export interface ParsedTimeValue {
  readonly isoTime: string;
  readonly hour: number;
  readonly minute: number;
  readonly second?: number;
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

export interface ExtractDatesOptions {
  readonly referenceYear?: number;
}

const CURRENCY_SYMBOL_TO_CODE: Readonly<Record<string, string>> = {
  "$": "USD",
  "\u20AC": "EUR",
  "\u00A3": "GBP",
  "\u00A5": "JPY"
};

const CURRENCY_AMOUNT_SOURCE = "(\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)([kKmMbBtT])?(?![a-zA-Z])";
const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/u;
const OFFSET_ZONE_SIGN_PATTERN = /^[+-]/u;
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

const ISO_DATE_PATTERN = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
const MONTH_DAY_DATE_PATTERN =
  /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,?\s*(\d{4}))?\b/gi;
const DAY_MONTH_DATE_PATTERN =
  /\b(\d{1,2})(?:st|nd|rd|th)?(?:\s+of)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?(?:\s*,?\s*(\d{4}))?\b/gi;
const SLASH_DATE_PATTERN = /(?<![/\d-])(\d{1,2})\/(\d{1,2})\/(\d{4})(?![/\d])/g;
const TIME_12H_PATTERN =
  /(?<![\d:.])(\d{1,2})(?::(\d{2})(?::(\d{2}))?)?\s*(a\.?m\.?|p\.?m\.?)(?![\w])/gi;
const TIME_24H_PATTERN =
  /(?<![Tt\d:+-])(\d{2}):(\d{2})(?::(\d{2}))?(?![\d:]|\s*(?:a\.?m\.?|p\.?m\.?)(?!\w))/gi;
const ISO_DATETIME_PATTERN = /\b(\d{4}-\d{2}-\d{2})[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:\d{2})?\b/g;
const FILE_EXTENSION_PATTERN = /(?<![\w.])([\w-]+)\.([a-z0-9]{1,10})\b/giu;
const DEFAULT_CURRENCY_CODES = ["USD", "EUR", "GBP", "CAD", "AUD", "JPY", "CHF", "NZD", "INR"] as const;
const DEFAULT_CURRENCY_CODE_SET: ReadonlySet<string> = new Set(DEFAULT_CURRENCY_CODES);

const MONTH_NAME_TO_NUMBER: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12
};

const LEAP_CHECK_YEAR = 2000;
const HOURS_PER_HALF_DAY = 12;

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
export function extractCurrencies(text: string, knownCurrencyCodes: readonly string[] = DEFAULT_CURRENCY_CODES): readonly ParsedCurrencyValue[] {
  const matched: Array<{ readonly start: number; readonly end: number; readonly value: ParsedCurrencyValue }> = [];

  const overlapsExisting = (start: number, end: number): boolean =>
    matched.some((entry) => start < entry.end && end > entry.start);

  const record = (start: number, raw: string, amount: number, currency: string): void => {
    const end = start + raw.length;
    if (!Number.isFinite(amount) || overlapsExisting(start, end)) return;
    matched.push({ start, end, value: { amount, currency, raw } });
  };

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

  matched.sort((left, right) => left.start - right.start);
  return matched.map((entry) => entry.value);
}

/** Extracts numeric ratings and scales (e.g., `4.5/5`, `4.5 stars`, `4 out of 5`). */
export function extractRatings(text: string): readonly ParsedRatingValue[] {
  const results: ParsedRatingValue[] = [];
  const coveredRanges: Array<readonly [number, number]> = [];

  const overlapsCovered = (start: number, end: number): boolean =>
    coveredRanges.some(([existingStart, existingEnd]) => start < existingEnd && end > existingStart);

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

  return results;
}

/** Extracts percentage values (e.g., `25%`, `12.5 percent`). */
export function extractPercents(text: string): readonly ParsedPercentValue[] {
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

  for (const match of text.matchAll(LABEL_COUNT_PATTERN)) {
    const label = match[1];
    const valueRaw = match[2];
    const suffix = match[3];
    const index = match.index;
    if (label === undefined || valueRaw === undefined || index === undefined) continue;
    pushMatch(index, match[0], valueRaw, label, suffix);
  }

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

  return results;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const checkYear = year === 0 ? LEAP_CHECK_YEAR : year;
  if (!Number.isInteger(checkYear) || checkYear < 1000 || checkYear > 9999) {
    return false;
  }
  const candidate = new Date(Date.UTC(checkYear, month - 1, day));
  return (
    candidate.getUTCFullYear() === checkYear &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === day
  );
}

function formatTwoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

function formatIsoDate(year: number, month: number, day: number): string {
  const monthPart = formatTwoDigits(month);
  const dayPart = formatTwoDigits(day);
  return year === 0 ? `--${monthPart}-${dayPart}` : `${String(year).padStart(4, "0")}-${monthPart}-${dayPart}`;
}

function resolveOptionalYear(yearRaw: string | undefined, referenceYear: number | undefined): number | undefined {
  if (yearRaw !== undefined) {
    const parsed = Number(yearRaw);
    if (!Number.isInteger(parsed) || parsed < 1000 || parsed > 9999) {
      return undefined;
    }
    return parsed;
  }
  if (referenceYear !== undefined) {
    if (!Number.isInteger(referenceYear) || referenceYear < 1000 || referenceYear > 9999) {
      return undefined;
    }
    return referenceYear;
  }
  return 0;
}

/** Extracts calendar-valid ISO-8601 dates (`YYYY-MM-DD`). */
export function extractIsoDates(text: string): readonly ParsedDateValue[] {
  const results: ParsedDateValue[] = [];

  for (const match of text.matchAll(ISO_DATE_PATTERN)) {
    const yearRaw = match[1];
    const monthRaw = match[2];
    const dayRaw = match[3];
    if (yearRaw === undefined || monthRaw === undefined || dayRaw === undefined) continue;
    const year = Number(yearRaw);
    const month = Number(monthRaw);
    const day = Number(dayRaw);
    if (!isValidCalendarDate(year, month, day)) continue;
    results.push({
      isoDate: match[0],
      year,
      month,
      day,
      raw: match[0]
    });
  }

  return results;
}

/**
 * Extracts calendar-valid ISO-8601 and natural English dates (`March 15, 2026`, `Mar 15`,
 * `15 Mar 2026`, `03/15/2026`). Year-less dates use `options.referenceYear` when provided,
 * or `year: 0` with ISO month-day form `--MM-DD` to remain deterministic across clocks.
 */
export function extractDates(
  text: string,
  options: ExtractDatesOptions = {}
): readonly ParsedDateValue[] {
  const matched: Array<{ readonly start: number; readonly end: number; readonly value: ParsedDateValue }> = [];

  const overlapsExisting = (start: number, end: number): boolean =>
    matched.some((entry) => start < entry.end && end > entry.start);

  const record = (start: number, raw: string, year: number, month: number, day: number): void => {
    const end = start + raw.length;
    if (overlapsExisting(start, end) || !isValidCalendarDate(year, month, day)) return;
    matched.push({
      start,
      end,
      value: {
        isoDate: formatIsoDate(year, month, day),
        year,
        month,
        day,
        raw
      }
    });
  };

  for (const match of text.matchAll(ISO_DATE_PATTERN)) {
    const yearRaw = match[1];
    const monthRaw = match[2];
    const dayRaw = match[3];
    const index = match.index;
    if (yearRaw === undefined || monthRaw === undefined || dayRaw === undefined || index === undefined) continue;
    const year = Number(yearRaw);
    if (year < 1000 || year > 9999) continue;
    record(index, match[0], year, Number(monthRaw), Number(dayRaw));
  }

  for (const match of text.matchAll(MONTH_DAY_DATE_PATTERN)) {
    const monthRaw = match[1];
    const dayRaw = match[2];
    const yearRaw = match[3];
    const index = match.index;
    if (monthRaw === undefined || dayRaw === undefined || index === undefined) continue;
    const month = MONTH_NAME_TO_NUMBER[monthRaw.toLowerCase()];
    const year = resolveOptionalYear(yearRaw, options.referenceYear);
    if (month === undefined || year === undefined) continue;
    record(index, match[0], year, month, Number(dayRaw));
  }

  for (const match of text.matchAll(DAY_MONTH_DATE_PATTERN)) {
    const dayRaw = match[1];
    const monthRaw = match[2];
    const yearRaw = match[3];
    const index = match.index;
    if (dayRaw === undefined || monthRaw === undefined || index === undefined) continue;
    const month = MONTH_NAME_TO_NUMBER[monthRaw.toLowerCase()];
    const year = resolveOptionalYear(yearRaw, options.referenceYear);
    if (month === undefined || year === undefined) continue;
    record(index, match[0], year, month, Number(dayRaw));
  }

  for (const match of text.matchAll(SLASH_DATE_PATTERN)) {
    const monthRaw = match[1];
    const dayRaw = match[2];
    const yearRaw = match[3];
    const index = match.index;
    if (monthRaw === undefined || dayRaw === undefined || yearRaw === undefined || index === undefined) continue;
    const year = Number(yearRaw);
    if (year < 1000 || year > 9999) continue;
    record(index, match[0], year, Number(monthRaw), Number(dayRaw));
  }

  matched.sort((left, right) => left.start - right.start);
  return matched.map((entry) => entry.value);
}

/**
 * Extracts valid 12-hour (`10:30 AM`, `2:45pm`, `5pm`) and 24-hour (`14:30`, `09:05:12`)
 * clock times while ignoring ISO date-time suffixes and numeric timezone offsets.
 */
export function extractTimes(text: string): readonly ParsedTimeValue[] {
  const matched: Array<{ readonly start: number; readonly end: number; readonly value: ParsedTimeValue }> = [];

  const overlapsExisting = (start: number, end: number): boolean =>
    matched.some((entry) => start < entry.end && end > entry.start);

  const record = (
    start: number,
    raw: string,
    hour: number,
    minute: number,
    second: number | undefined
  ): void => {
    const end = start + raw.length;
    if (overlapsExisting(start, end)) return;
    if (
      !Number.isInteger(hour) ||
      !Number.isInteger(minute) ||
      hour < 0 ||
      hour > 23 ||
      minute < 0 ||
      minute > 59
    ) {
      return;
    }
    if (second !== undefined && (!Number.isInteger(second) || second < 0 || second > 59)) {
      return;
    }
    const base = `${formatTwoDigits(hour)}:${formatTwoDigits(minute)}`;
    const isoTime = second !== undefined ? `${base}:${formatTwoDigits(second)}` : base;
    matched.push({
      start,
      end,
      value: {
        isoTime,
        hour,
        minute,
        ...(second !== undefined ? { second } : {}),
        raw
      }
    });
  };

  for (const match of text.matchAll(TIME_12H_PATTERN)) {
    const hourRaw = match[1];
    const minuteRaw = match[2];
    const secondRaw = match[3];
    const meridiemRaw = match[4];
    const index = match.index;
    if (hourRaw === undefined || meridiemRaw === undefined || index === undefined) continue;
    const rawHour = Number(hourRaw);
    if (!Number.isInteger(rawHour) || rawHour < 1 || rawHour > HOURS_PER_HALF_DAY) continue;
    const minute = minuteRaw !== undefined ? Number(minuteRaw) : 0;
    const second = secondRaw !== undefined ? Number(secondRaw) : undefined;
    const isPm = meridiemRaw.toLowerCase().startsWith("p");
    const hour24 = (rawHour % HOURS_PER_HALF_DAY) + (isPm ? HOURS_PER_HALF_DAY : 0);
    record(index, match[0], hour24, minute, second);
  }

  for (const match of text.matchAll(TIME_24H_PATTERN)) {
    const hourRaw = match[1];
    const minuteRaw = match[2];
    const secondRaw = match[3];
    const index = match.index;
    if (hourRaw === undefined || minuteRaw === undefined || index === undefined) continue;
    const second = secondRaw !== undefined ? Number(secondRaw) : undefined;
    record(index, match[0], Number(hourRaw), Number(minuteRaw), second);
  }

  matched.sort((left, right) => left.start - right.start);
  return matched.map((entry) => entry.value);
}

function extractIsoDateTimes(text: string): readonly { readonly isoDateTime: string; readonly raw: string }[] {
  const results: Array<{ readonly isoDateTime: string; readonly raw: string }> = [];
  for (const match of text.matchAll(ISO_DATETIME_PATTERN)) {
    const date = match[1];
    const hourRaw = match[2];
    const minuteRaw = match[3];
    const secondRaw = match[4];
    const fractionRaw = match[5];
    const zone = match[6] ?? "";
    const hour = Number(hourRaw);
    const minute = Number(minuteRaw);
    const second = secondRaw === undefined ? 0 : Number(secondRaw);
    if (date === undefined || hourRaw === undefined || minuteRaw === undefined) continue;
    if (extractIsoDates(date).length === 0 || hour > 23 || minute > 59 || second > 59) continue;
    if (OFFSET_ZONE_SIGN_PATTERN.test(zone)) {
      const [offsetHour, offsetMinute] = zone.slice(1).split(":").map(Number);
      if (offsetHour === undefined || offsetMinute === undefined || offsetHour > 23 || offsetMinute > 59) continue;
    }
    const seconds = secondRaw === undefined ? "" : `:${secondRaw}${fractionRaw !== undefined ? `.${fractionRaw}` : ""}`;
    results.push({ isoDateTime: `${date}T${hourRaw}:${minuteRaw}${seconds}${zone}`, raw: match[0] });
  }
  return results;
}

function extractFileExtensions(text: string): readonly { readonly extension: string; readonly raw: string }[] {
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

const HAS_DIGIT_PATTERN = /\d/;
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

/** Runs all deterministic typed value and unit extractors over input text. */
export function extractTypedValues(
  text: string,
  options: { readonly currencyCodes?: readonly string[]; readonly referenceYear?: number } = {}
): ExtractedValues {
  if (!HAS_DIGIT_PATTERN.test(text)) {
    const fileExtensions = text.includes(".") ? extractFileExtensions(text) : EMPTY_LIST;
    const relativeTimeSpans = extractRelativeTimeSpans(text, EMPTY_LIST);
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

  const meridiemTimes = times.filter((t) => /[ap]\.?m\.?/i.test(t.raw));
  const nonDurationExclusions: DurationTextSpan[] = [
    ...collectRawSpans(text, dateTimes),
    ...collectRawSpans(text, dates),
    ...collectRawSpans(text, meridiemTimes),
    ...collectRawSpans(text, currencies),
    ...collectRawSpans(text, ratings),
    ...collectRawSpans(text, percents)
  ];

  const relativeTimeSpans = extractRelativeTimeSpans(text, nonDurationExclusions);
  const relativeTimes: ParsedRelativeTimeValue[] = relativeTimeSpans.map(({ deltaSeconds, raw }) => ({
    deltaSeconds,
    raw
  }));

  const durationSpans = extractDurationSpans(text, [
    ...nonDurationExclusions,
    ...relativeTimeSpans
  ]);
  const durations: ParsedDurationValue[] = durationSpans.map(({ seconds, raw }) => ({
    seconds,
    raw
  }));

  const allClaimedForMetrics: DurationTextSpan[] = [
    ...nonDurationExclusions,
    ...collectRawSpans(text, times),
    ...relativeTimeSpans,
    ...durationSpans
  ];
  const abbreviatedNumbers = extractAbbreviatedNumbers(text, allClaimedForMetrics);
  const metrics = extractMetrics(text, { excludedRanges: allClaimedForMetrics, currencyCodes });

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
