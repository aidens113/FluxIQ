export interface DurationTextSpan {
  readonly start: number;
  readonly end: number;
}

export interface ParsedDurationValue {
  readonly seconds: number;
  readonly raw: string;
}

export interface ParsedDurationSpan extends ParsedDurationValue, DurationTextSpan {}

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3_600;
const SECONDS_PER_DAY = 86_400;
const SECONDS_PER_WEEK = 604_800;

const DURATION_UNIT_SECONDS: Readonly<Record<string, number>> = {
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

const UNIT_TOKEN_SOURCE = "(?:weeks?|wks?|days?|hours?|hrs?|minutes?|mins?|seconds?|secs?|w|d|h|m|s)";
const COMPONENT_SOURCE = `(\\d+(?:\\.\\d+)?)\\s*(${UNIT_TOKEN_SOURCE})(?![a-zA-Z])`;
const COMPOUND_DURATION_PATTERN = new RegExp(
  `(?<![\\w.-])${COMPONENT_SOURCE}(?:(?:\\s*,?\\s+(?:and\\s+)?|\\s*)${COMPONENT_SOURCE})*`,
  "gi"
);
const SINGLE_COMPONENT_PATTERN = new RegExp(COMPONENT_SOURCE, "gi");
const COLON_HMS_PATTERN = /(?<![Tt\d:+-])(\d{1,4}):([0-5]\d):([0-5]\d)(?![\d:]|\s*(?:a\.?m\.?|p\.?m\.?)(?!\w))/gi;
const COLON_MS_PATTERN = /(?<![Tt\d:+-])(\d{1,2}):([0-5]\d)(?![\d:]|\s*(?:a\.?m\.?|p\.?m\.?)(?!\w))/gi;
const RELATIVE_SUFFIX_PATTERN = /^\s*(?:ago|from\s+now)\b/i;
const MAGNITUDE_SUFFIX_LOOKAHEAD_PATTERN = /^\s*\+/;
const NON_MINUTE_FOLLOW_WORD_PATTERN =
  /^\s+(?:views?|stars?|points?|comments?|users?|followers?|subscribers?|downloads?|installs?|upvotes?|votes?|likes?|answers?|replies|posts?|results?|records?|items?|units?|orders?|issues?|forks?|citations?|stars?|dollars?|euros?)\b/i;

function overlapsAny(start: number, end: number, spans: readonly DurationTextSpan[]): boolean {
  return spans.some((span) => start < span.end && end > span.start);
}

function roundSeconds(total: number): number {
  const rounded = Math.round(total);
  return Math.abs(total - rounded) < 1e-6 ? rounded : Number(total.toFixed(3));
}

function isValidSingleLetterUnit(rawNumber: string, rawUnit: string, isCompound: boolean, trailing: string): boolean {
  if (rawUnit.length !== 1) return true;
  if (rawUnit !== rawUnit.toLowerCase()) return isCompound;
  if (MAGNITUDE_SUFFIX_LOOKAHEAD_PATTERN.test(trailing)) return false;
  if (rawUnit === "m" && !isCompound) {
    if (rawNumber.includes(".")) return false;
    if (NON_MINUTE_FOLLOW_WORD_PATTERN.test(trailing)) return false;
  }
  return true;
}

/**
 * Extracts duration expressions (e.g. `127 hours 18 minutes`, `3d 4h 22m`, `2h30m`,
 * `04:22`, `1:04:22`) with their source spans, converting each to canonical seconds.
 */
export function extractDurationSpans(
  text: string,
  excludedRanges: readonly DurationTextSpan[] = []
): readonly ParsedDurationSpan[] {
  const matched: ParsedDurationSpan[] = [];

  const isExcluded = (start: number, end: number): boolean =>
    overlapsAny(start, end, excludedRanges) || overlapsAny(start, end, matched);

  for (const match of text.matchAll(COMPOUND_DURATION_PATTERN)) {
    const raw = match[0];
    const index = match.index;
    if (index === undefined) continue;
    const end = index + raw.length;
    if (isExcluded(index, end)) continue;
    const trailing = text.slice(end);
    if (RELATIVE_SUFFIX_PATTERN.test(trailing)) continue;

    const components = [...raw.matchAll(SINGLE_COMPONENT_PATTERN)];
    if (components.length === 0) continue;
    const unitRank: Readonly<Record<string, number>> = {
      [604_800]: 5,
      [86_400]: 4,
      [3_600]: 3,
      [60]: 2,
      [1]: 1
    };

    // Split greedily joined runs whenever unit rank stops strictly decreasing
    // (e.g. "2h30m and 1 hour, 2 minutes and 3 seconds" -> two separate durations).
    type ComponentPart = {
      readonly start: number;
      readonly end: number;
      readonly amountRaw: string;
      readonly rawUnit: string;
      readonly multiplier: number;
      readonly amount: number;
      readonly rank: number;
    };
    const groups: ComponentPart[][] = [];
    for (const component of components) {
      const amountRaw = component[1];
      const rawUnit = component[2];
      const compOffset = component.index;
      if (amountRaw === undefined || rawUnit === undefined || compOffset === undefined) continue;
      const multiplier = DURATION_UNIT_SECONDS[rawUnit.toLowerCase()];
      const amount = Number(amountRaw);
      if (multiplier === undefined || !Number.isFinite(amount) || amount < 0) continue;
      const rank = unitRank[multiplier] ?? 0;
      const part: ComponentPart = {
        start: index + compOffset,
        end: index + compOffset + component[0].length,
        amountRaw,
        rawUnit,
        multiplier,
        amount,
        rank
      };
      const currentGroup = groups[groups.length - 1];
      const prevPart = currentGroup !== undefined ? currentGroup[currentGroup.length - 1] : undefined;
      if (currentGroup !== undefined && prevPart !== undefined && rank < prevPart.rank) {
        currentGroup.push(part);
      } else {
        groups.push([part]);
      }
    }

    for (const group of groups) {
      const first = group[0];
      const last = group[group.length - 1];
      if (first === undefined || last === undefined) continue;
      const isCompound = group.length > 1;
      const groupTrailing = text.slice(last.end);
      if (RELATIVE_SUFFIX_PATTERN.test(groupTrailing)) continue;
      if (isExcluded(first.start, last.end)) continue;

      let totalSeconds = 0;
      let valid = true;
      for (const part of group) {
        if (!isValidSingleLetterUnit(part.amountRaw, part.rawUnit, isCompound, groupTrailing)) {
          valid = false;
          break;
        }
        totalSeconds += part.amount * part.multiplier;
      }
      if (!valid || !Number.isFinite(totalSeconds)) continue;
      matched.push({
        start: first.start,
        end: last.end,
        seconds: roundSeconds(totalSeconds),
        raw: text.slice(first.start, last.end)
      });
    }
  }

  for (const match of text.matchAll(COLON_HMS_PATTERN)) {
    const raw = match[0];
    const index = match.index;
    const hRaw = match[1];
    const mRaw = match[2];
    const sRaw = match[3];
    if (index === undefined || hRaw === undefined || mRaw === undefined || sRaw === undefined) continue;
    const end = index + raw.length;
    if (isExcluded(index, end)) continue;
    const seconds = Number(hRaw) * 3_600 + Number(mRaw) * 60 + Number(sRaw);
    matched.push({ start: index, end, seconds, raw });
  }

  for (const match of text.matchAll(COLON_MS_PATTERN)) {
    const raw = match[0];
    const index = match.index;
    const mRaw = match[1];
    const sRaw = match[2];
    if (index === undefined || mRaw === undefined || sRaw === undefined) continue;
    const end = index + raw.length;
    if (isExcluded(index, end)) continue;
    const minutes = Number(mRaw);
    const secondsPart = Number(sRaw);
    if (minutes > 59) continue;
    matched.push({ start: index, end, seconds: minutes * 60 + secondsPart, raw });
  }

  matched.sort((left, right) => left.start - right.start);
  return matched;
}

/** Extracts duration expressions normalized to canonical seconds. */
export function extractDurations(
  text: string,
  excludedRanges: readonly DurationTextSpan[] = []
): readonly ParsedDurationValue[] {
  return extractDurationSpans(text, excludedRanges).map(({ seconds, raw }) => ({ seconds, raw }));
}
