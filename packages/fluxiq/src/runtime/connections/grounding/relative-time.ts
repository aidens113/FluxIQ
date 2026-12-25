import type { DurationTextSpan } from "./duration.ts";

export interface ParsedRelativeTimeValue {
  readonly deltaSeconds: number;
  readonly raw: string;
}

export interface ParsedRelativeTimeSpan extends ParsedRelativeTimeValue, DurationTextSpan {}

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3_600;
const SECONDS_PER_DAY = 86_400;
const SECONDS_PER_WEEK = 7 * SECONDS_PER_DAY;
const SECONDS_PER_MONTH = 30 * SECONDS_PER_DAY;
const SECONDS_PER_YEAR = 365 * SECONDS_PER_DAY;

const RELATIVE_UNIT_SECONDS: Readonly<Record<string, number>> = {
  y: SECONDS_PER_YEAR,
  yr: SECONDS_PER_YEAR,
  yrs: SECONDS_PER_YEAR,
  year: SECONDS_PER_YEAR,
  years: SECONDS_PER_YEAR,
  mo: SECONDS_PER_MONTH,
  mos: SECONDS_PER_MONTH,
  month: SECONDS_PER_MONTH,
  months: SECONDS_PER_MONTH,
  w: SECONDS_PER_WEEK,
  wk: SECONDS_PER_WEEK,
  wks: SECONDS_PER_WEEK,
  week: SECONDS_PER_WEEK,
  weeks: SECONDS_PER_WEEK,
  d: SECONDS_PER_DAY,
  day: SECONDS_PER_DAY,
  days: SECONDS_PER_DAY,
  h: SECONDS_PER_HOUR,
  hr: SECONDS_PER_HOUR,
  hrs: SECONDS_PER_HOUR,
  hour: SECONDS_PER_HOUR,
  hours: SECONDS_PER_HOUR,
  m: SECONDS_PER_MINUTE,
  min: SECONDS_PER_MINUTE,
  mins: SECONDS_PER_MINUTE,
  minute: SECONDS_PER_MINUTE,
  minutes: SECONDS_PER_MINUTE,
  s: 1,
  sec: 1,
  secs: 1,
  second: 1,
  seconds: 1
};

const REL_UNIT_SOURCE =
  "(?:years?|yrs?|months?|mos?|weeks?|wks?|days?|hours?|hrs?|minutes?|mins?|seconds?|secs?|y|w|d|h|m|s)";
const REL_COMPONENT_SOURCE = `(?:(\\d+(?:\\.\\d+)?)|an?)\\s*(${REL_UNIT_SOURCE})(?![a-zA-Z])`;
const RELATIVE_AGO_PATTERN = new RegExp(
  `(?<![\\w.-])${REL_COMPONENT_SOURCE}(?:(?:\\s*,?\\s+(?:and\\s+)?|\\s*)${REL_COMPONENT_SOURCE})*\\s+ago\\b`,
  "gi"
);
const RELATIVE_FUTURE_PATTERN = new RegExp(
  `\\bin\\s+${REL_COMPONENT_SOURCE}(?:(?:\\s*,?\\s+(?:and\\s+)?|\\s*)${REL_COMPONENT_SOURCE})*(?!\\w)`,
  "gi"
);
const REL_SINGLE_COMPONENT_PATTERN = new RegExp(REL_COMPONENT_SOURCE, "gi");
const SPECIAL_RELATIVE_PATTERN = /\b(just\s+now|right\s+now|yesterday|tomorrow)\b/gi;

function overlapsAny(start: number, end: number, spans: readonly DurationTextSpan[]): boolean {
  return spans.some((span) => start < span.end && end > span.start);
}

function sumRelativeComponents(fragment: string): number | undefined {
  const components = [...fragment.matchAll(REL_SINGLE_COMPONENT_PATTERN)];
  if (components.length === 0) return undefined;
  let total = 0;
  for (const component of components) {
    const amountRaw = component[1];
    const unitRaw = component[2];
    if (unitRaw === undefined) return undefined;
    if (unitRaw.length === 1 && unitRaw !== unitRaw.toLowerCase()) return undefined;
    const multiplier = RELATIVE_UNIT_SECONDS[unitRaw.toLowerCase()];
    if (multiplier === undefined) return undefined;
    const amount = amountRaw !== undefined ? Number(amountRaw) : 1;
    if (!Number.isFinite(amount) || amount < 0) return undefined;
    total += amount * multiplier;
  }
  const rounded = Math.round(total);
  return Math.abs(total - rounded) < 1e-6 ? rounded : Number(total.toFixed(3));
}

/**
 * Extracts relative time expressions (e.g. `3 hours ago`, `2d ago`, `15 minutes ago`,
 * `just now`, `yesterday`, `in 2 hours`) with their spans as canonical delta seconds.
 * Past offsets are negative, future offsets are positive, and `just now` is `0`.
 */
export function extractRelativeTimeSpans(
  text: string,
  excludedRanges: readonly DurationTextSpan[] = []
): readonly ParsedRelativeTimeSpan[] {
  const matched: ParsedRelativeTimeSpan[] = [];

  const isExcluded = (start: number, end: number): boolean =>
    overlapsAny(start, end, excludedRanges) || overlapsAny(start, end, matched);

  for (const match of text.matchAll(RELATIVE_AGO_PATTERN)) {
    const raw = match[0];
    const index = match.index;
    if (index === undefined) continue;
    const end = index + raw.length;
    if (isExcluded(index, end)) continue;
    const body = raw.replace(/\s+ago$/i, "");
    const magnitude = sumRelativeComponents(body);
    if (magnitude === undefined) continue;
    matched.push({ start: index, end, deltaSeconds: magnitude === 0 ? 0 : -magnitude, raw });
  }

  for (const match of text.matchAll(RELATIVE_FUTURE_PATTERN)) {
    const raw = match[0];
    const index = match.index;
    if (index === undefined) continue;
    const end = index + raw.length;
    if (isExcluded(index, end)) continue;
    const body = raw.replace(/^in\s+/i, "");
    const magnitude = sumRelativeComponents(body);
    if (magnitude === undefined) continue;
    matched.push({ start: index, end, deltaSeconds: magnitude, raw });
  }

  for (const match of text.matchAll(SPECIAL_RELATIVE_PATTERN)) {
    const raw = match[0];
    const index = match.index;
    if (index === undefined) continue;
    const end = index + raw.length;
    if (isExcluded(index, end)) continue;
    const lower = raw.toLowerCase().replace(/\s+/g, " ");
    const deltaSeconds = lower === "yesterday" ? -SECONDS_PER_DAY : lower === "tomorrow" ? SECONDS_PER_DAY : 0;
    matched.push({ start: index, end, deltaSeconds, raw });
  }

  matched.sort((left, right) => left.start - right.start);
  return matched;
}

/** Extracts relative time expressions normalized to canonical delta seconds. */
export function extractRelativeTimes(
  text: string,
  excludedRanges: readonly DurationTextSpan[] = []
): readonly ParsedRelativeTimeValue[] {
  return extractRelativeTimeSpans(text, excludedRanges).map(({ deltaSeconds, raw }) => ({
    deltaSeconds,
    raw
  }));
}
