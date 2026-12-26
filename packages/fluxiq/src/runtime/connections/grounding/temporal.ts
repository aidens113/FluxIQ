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

export interface ExtractDatesOptions {
  readonly referenceYear?: number;
}

const HAS_DIGIT_PATTERN = /\d/;
const OFFSET_ZONE_SIGN_PATTERN = /^[+-]/u;
const MONTH_CUE_PATTERN = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i;
const TIME_12H_CUE_PATTERN = /[ap]\.?m\.?(?![\w])/i;
const EMPTY_LIST: readonly never[] = Object.freeze([]);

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
  if (!HAS_DIGIT_PATTERN.test(text) || !text.includes("-")) return EMPTY_LIST;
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
  if (!HAS_DIGIT_PATTERN.test(text)) return EMPTY_LIST;
  const hasDash = text.includes("-");
  const hasSlash = text.includes("/");
  const hasMonth = MONTH_CUE_PATTERN.test(text);
  if (!hasDash && !hasSlash && !hasMonth) return EMPTY_LIST;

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

  if (hasDash) {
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
  }

  if (hasMonth) {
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
  }

  if (hasSlash) {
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
  }

  if (matched.length === 0) return EMPTY_LIST;
  matched.sort((left, right) => left.start - right.start);
  return matched.map((entry) => entry.value);
}

/**
 * Extracts valid 12-hour (`10:30 AM`, `2:45pm`, `5pm`) and 24-hour (`14:30`, `09:05:12`)
 * clock times while ignoring ISO date-time suffixes and numeric timezone offsets.
 */
export function extractTimes(text: string): readonly ParsedTimeValue[] {
  if (!HAS_DIGIT_PATTERN.test(text)) return EMPTY_LIST;
  const has12h = TIME_12H_CUE_PATTERN.test(text);
  const hasColon = text.includes(":");
  if (!has12h && !hasColon) return EMPTY_LIST;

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

  if (has12h) {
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
  }

  if (hasColon) {
    for (const match of text.matchAll(TIME_24H_PATTERN)) {
      const hourRaw = match[1];
      const minuteRaw = match[2];
      const secondRaw = match[3];
      const index = match.index;
      if (hourRaw === undefined || minuteRaw === undefined || index === undefined) continue;
      const second = secondRaw !== undefined ? Number(secondRaw) : undefined;
      record(index, match[0], Number(hourRaw), Number(minuteRaw), second);
    }
  }

  if (matched.length === 0) return EMPTY_LIST;
  matched.sort((left, right) => left.start - right.start);
  return matched.map((entry) => entry.value);
}

/** Extracts calendar-valid ISO-8601 date-time strings (`YYYY-MM-DDTHH:MM(:SS)(Z|±HH:MM)`). */
export function extractIsoDateTimes(
  text: string
): readonly { readonly isoDateTime: string; readonly raw: string }[] {
  if (!text.includes("-") || !text.includes(":") || !HAS_DIGIT_PATTERN.test(text)) return EMPTY_LIST;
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
