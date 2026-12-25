import type {
  DerivationStep,
  FactAtom,
  TruthValue
} from "@fluxiq/contracts/connections";
import type { BuiltinAssertion } from "./text-match.ts";

/** Supported deterministic format validator kinds. */
export type FormatKind =
  | "email"
  | "uri"
  | "uuid"
  | "semver"
  | "iso_date"
  | "iso_datetime"
  | "mime"
  | "json";

/** Upper character length bound for non-JSON format checks (ReDoS/CPU guard). */
export const MAX_FORMAT_LEN = 4096;

/** Upper character length bound for JSON format validation. */
export const MAX_JSON_LEN = 65536;

const SUPPORTED_KINDS: ReadonlySet<string> = new Set<FormatKind>([
  "email",
  "uri",
  "uuid",
  "semver",
  "iso_date",
  "iso_datetime",
  "mime",
  "json"
]);

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isAsciiUpper(code: number): boolean {
  return code >= 65 && code <= 90;
}

function isAsciiLower(code: number): boolean {
  return code >= 97 && code <= 122;
}

function isAsciiAlpha(code: number): boolean {
  return isAsciiUpper(code) || isAsciiLower(code);
}

function isAsciiAlphaNum(code: number): boolean {
  return isAsciiAlpha(code) || isAsciiDigit(code);
}

function isAsciiHex(code: number): boolean {
  return (
    isAsciiDigit(code) ||
    (code >= 65 && code <= 70) ||
    (code >= 97 && code <= 102)
  );
}

function isAllDigits(text: string): boolean {
  if (text.length === 0) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (!isAsciiDigit(text.charCodeAt(i))) return false;
  }
  return true;
}

function parseFixedDigits(text: string, start: number, length: number): number | undefined {
  if (start + length > text.length) return undefined;
  let total = 0;
  for (let i = 0; i < length; i += 1) {
    const code = text.charCodeAt(start + i);
    if (!isAsciiDigit(code)) return undefined;
    total = total * 10 + (code - 48);
  }
  return total;
}

function isGregorianLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInGregorianMonth(year: number, month: number): number {
  if (month === 2) return isGregorianLeapYear(year) ? 29 : 28;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
}

/** Pure Gregorian civil-date to days-since-1970-01-01 conversion (no host timezone dependency). */
function daysFromCivil(year: number, month: number, day: number): number {
  const adjustedYear = month <= 2 ? year - 1 : year;
  const era = Math.floor(adjustedYear / 400);
  const yearOfEra = adjustedYear - era * 400;
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

function parseIsoDatePrefix(
  text: string
): { readonly year: number; readonly month: number; readonly day: number } | undefined {
  if (text.length < 10) return undefined;
  if (text.charCodeAt(4) !== 45 || text.charCodeAt(7) !== 45) return undefined;
  const year = parseFixedDigits(text, 0, 4);
  const month = parseFixedDigits(text, 5, 2);
  const day = parseFixedDigits(text, 8, 2);
  if (year === undefined || month === undefined || day === undefined) return undefined;
  if (month < 1 || month > 12) return undefined;
  const maxDay = daysInGregorianMonth(year, month);
  if (day < 1 || day > maxDay) return undefined;
  return { year, month, day };
}

function parseIsoDateParts(
  text: string
): { readonly year: number; readonly month: number; readonly day: number } | undefined {
  if (text.length !== 10) return undefined;
  return parseIsoDatePrefix(text);
}

/**
 * Parses a strict ISO-8601 date (`YYYY-MM-DD`, treated as UTC midnight) or UTC/offset datetime
 * (`YYYY-MM-DDTHH:MM:SS(.frac)?(Z|[+-]HH:MM)`) into UTC epoch milliseconds without host timezone.
 * Returns `undefined` for timezone-less datetimes or invalid calendar dates.
 */
export function parseStrictIsoTimestampMs(value: string): number | undefined {
  if (value.length === 10) {
    const date = parseIsoDateParts(value);
    if (date === undefined) return undefined;
    return daysFromCivil(date.year, date.month, date.day) * 86_400_000;
  }

  if (value.length < 20 || value.length > 64) return undefined;
  if (value.charCodeAt(10) !== 84) return undefined; // 'T'
  if (value.charCodeAt(13) !== 58 || value.charCodeAt(16) !== 58) return undefined; // ':'

  const date = parseIsoDatePrefix(value);
  if (date === undefined) return undefined;

  const hour = parseFixedDigits(value, 11, 2);
  const minute = parseFixedDigits(value, 14, 2);
  const second = parseFixedDigits(value, 17, 2);
  if (hour === undefined || minute === undefined || second === undefined) return undefined;
  if (hour > 23 || minute > 59 || second > 59) return undefined;

  let cursor = 19;
  let fracMs = 0;
  if (cursor < value.length && value.charCodeAt(cursor) === 46) {
    cursor += 1;
    const fracStart = cursor;
    while (cursor < value.length && isAsciiDigit(value.charCodeAt(cursor))) {
      cursor += 1;
    }
    const fracLen = cursor - fracStart;
    if (fracLen < 1 || fracLen > 9) return undefined;
    const fracDigits = value.slice(fracStart, cursor);
    fracMs = Number(`0.${fracDigits}`) * 1000;
  }

  let offsetMinutes = 0;
  if (cursor === value.length - 1 && value.charCodeAt(cursor) === 90) {
    // 'Z'
    offsetMinutes = 0;
  } else if (cursor === value.length - 6) {
    const signCode = value.charCodeAt(cursor);
    if ((signCode !== 43 && signCode !== 45) || value.charCodeAt(cursor + 3) !== 58) {
      return undefined;
    }
    const offHour = parseFixedDigits(value, cursor + 1, 2);
    const offMinute = parseFixedDigits(value, cursor + 4, 2);
    if (offHour === undefined || offMinute === undefined) return undefined;
    if (offHour > 23 || offMinute > 59) return undefined;
    const sign = signCode === 43 ? 1 : -1;
    offsetMinutes = sign * (offHour * 60 + offMinute);
  } else {
    // Reject timezone-less timestamps or trailing garbage.
    return undefined;
  }

  const days = daysFromCivil(date.year, date.month, date.day);
  return (
    days * 86_400_000 +
    hour * 3_600_000 +
    minute * 60_000 +
    second * 1000 +
    fracMs -
    offsetMinutes * 60_000
  );
}

function isEmailLocalChar(code: number): boolean {
  if (isAsciiAlphaNum(code)) return true;
  switch (code) {
    case 33: // !
    case 35: // #
    case 36: // $
    case 37: // %
    case 38: // &
    case 39: // '
    case 42: // *
    case 43: // +
    case 45: // -
    case 46: // .
    case 47: // /
    case 61: // =
    case 63: // ?
    case 94: // ^
    case 95: // _
    case 96: // `
    case 123: // {
    case 124: // |
    case 125: // }
    case 126: // ~
      return true;
    default:
      return false;
  }
}

function isValidEmail(value: string): boolean {
  if (value.length === 0 || value.length > 320 || value.length > MAX_FORMAT_LEN) return false;
  const atIndex = value.indexOf("@");
  if (atIndex <= 0 || value.indexOf("@", atIndex + 1) !== -1) return false;

  const local = value.slice(0, atIndex);
  const domain = value.slice(atIndex + 1);
  if (local.length === 0 || local.length > 64) return false;
  if (domain.length === 0 || domain.length > 253) return false;

  if (local.charCodeAt(0) === 46 || local.charCodeAt(local.length - 1) === 46) return false;
  let prevDot = false;
  for (let i = 0; i < local.length; i += 1) {
    const code = local.charCodeAt(i);
    if (!isEmailLocalChar(code)) return false;
    if (code === 46) {
      if (prevDot) return false;
      prevDot = true;
    } else {
      prevDot = false;
    }
  }

  if (domain.charCodeAt(0) === 46 || domain.charCodeAt(domain.length - 1) === 46) return false;
  const labels = domain.split(".");
  if (labels.length < 2) return false;

  for (const label of labels) {
    if (label.length === 0 || label.length > 63) return false;
    if (label.charCodeAt(0) === 45 || label.charCodeAt(label.length - 1) === 45) return false;
    for (let i = 0; i < label.length; i += 1) {
      const code = label.charCodeAt(i);
      if (!isAsciiAlphaNum(code) && code !== 45) return false;
    }
  }

  const tld = labels[labels.length - 1];
  if (tld === undefined || tld.length < 2) return false;
  for (let i = 0; i < tld.length; i += 1) {
    if (!isAsciiAlpha(tld.charCodeAt(i))) return false;
  }
  return true;
}

function isUriChar(code: number): boolean {
  if (isAsciiAlphaNum(code)) return true;
  switch (code) {
    case 45: // -
    case 46: // .
    case 95: // _
    case 126: // ~
    case 58: // :
    case 47: // /
    case 63: // ?
    case 35: // #
    case 91: // [
    case 93: // ]
    case 64: // @
    case 33: // !
    case 36: // $
    case 38: // &
    case 39: // '
    case 40: // (
    case 41: // )
    case 42: // *
    case 43: // +
    case 44: // ,
    case 59: // ;
    case 61: // =
    case 37: // %
      return true;
    default:
      return false;
  }
}

function isValidPort(portText: string): boolean {
  if (portText.length === 0 || portText.length > 5 || !isAllDigits(portText)) return false;
  const port = Number(portText);
  return Number.isInteger(port) && port >= 0 && port <= 65535;
}

function isValidAuthority(authority: string): boolean {
  const atIndex = authority.indexOf("@");
  if (atIndex !== -1 && authority.indexOf("@", atIndex + 1) !== -1) return false;
  const hostPort = atIndex === -1 ? authority : authority.slice(atIndex + 1);
  if (hostPort.length === 0) return false;

  if (hostPort.charCodeAt(0) === 91) {
    // Bracketed literal address [::1]
    const closeIdx = hostPort.indexOf("]");
    if (closeIdx <= 1) return false;
    for (let i = 1; i < closeIdx; i += 1) {
      const code = hostPort.charCodeAt(i);
      if (!isAsciiHex(code) && code !== 58 && code !== 46) return false;
    }
    if (closeIdx === hostPort.length - 1) return true;
    if (hostPort.charCodeAt(closeIdx + 1) !== 58) return false;
    return isValidPort(hostPort.slice(closeIdx + 2));
  }

  const colonIdx = hostPort.indexOf(":");
  if (colonIdx !== -1 && hostPort.indexOf(":", colonIdx + 1) !== -1) return false;
  const host = colonIdx === -1 ? hostPort : hostPort.slice(0, colonIdx);
  if (host.length === 0) return false;
  for (let i = 0; i < host.length; i += 1) {
    const code = host.charCodeAt(i);
    if (code === 91 || code === 93) return false;
  }
  if (colonIdx === -1) return true;
  return isValidPort(hostPort.slice(colonIdx + 1));
}

function isValidUri(value: string): boolean {
  if (value.length === 0 || value.length > MAX_FORMAT_LEN) return false;

  const colonIndex = value.indexOf(":");
  if (colonIndex < 1) return false;

  if (!isAsciiAlpha(value.charCodeAt(0))) return false;
  for (let i = 1; i < colonIndex; i += 1) {
    const code = value.charCodeAt(i);
    if (!isAsciiAlphaNum(code) && code !== 43 && code !== 45 && code !== 46) return false;
  }

  const restStart = colonIndex + 1;
  if (restStart >= value.length) return false;

  let hashCount = 0;
  for (let i = restStart; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 32 || code >= 127 || !isUriChar(code)) return false;
    if (code === 35) {
      hashCount += 1;
      if (hashCount > 1) return false;
    }
    if (code === 37) {
      if (
        i + 2 >= value.length ||
        !isAsciiHex(value.charCodeAt(i + 1)) ||
        !isAsciiHex(value.charCodeAt(i + 2))
      ) {
        return false;
      }
      i += 2;
    }
  }

  if (
    restStart + 1 < value.length &&
    value.charCodeAt(restStart) === 47 &&
    value.charCodeAt(restStart + 1) === 47
  ) {
    const authStart = restStart + 2;
    let authEnd = value.length;
    for (let i = authStart; i < value.length; i += 1) {
      const code = value.charCodeAt(i);
      if (code === 47 || code === 63 || code === 35) {
        authEnd = i;
        break;
      }
    }
    const authority = value.slice(authStart, authEnd);
    if (authority.length === 0) {
      const scheme = value.slice(0, colonIndex).toLowerCase();
      return scheme === "file" && authEnd < value.length && value.charCodeAt(authEnd) === 47;
    }
    return isValidAuthority(authority);
  }

  return true;
}

function isValidUuid(value: string): boolean {
  if (value.length !== 36) return false;
  for (let i = 0; i < 36; i += 1) {
    const code = value.charCodeAt(i);
    if (i === 8 || i === 13 || i === 18 || i === 23) {
      if (code !== 45) return false;
    } else if (!isAsciiHex(code)) {
      return false;
    }
  }
  return true;
}

function isSemverNumericId(segment: string): boolean {
  if (segment.length === 0 || !isAllDigits(segment)) return false;
  return segment.length === 1 || segment.charCodeAt(0) !== 48;
}

function isSemverIdentChars(segment: string): boolean {
  if (segment.length === 0) return false;
  for (let i = 0; i < segment.length; i += 1) {
    const code = segment.charCodeAt(i);
    if (!isAsciiAlphaNum(code) && code !== 45) return false;
  }
  return true;
}

function isValidSemver(value: string): boolean {
  if (value.length < 5 || value.length > MAX_FORMAT_LEN) return false;

  const plusIdx = value.indexOf("+");
  const beforeBuild = plusIdx === -1 ? value : value.slice(0, plusIdx);
  if (plusIdx !== -1) {
    const build = value.slice(plusIdx + 1);
    if (build.length === 0) return false;
    for (const part of build.split(".")) {
      if (!isSemverIdentChars(part)) return false;
    }
  }

  const dashIdx = beforeBuild.indexOf("-");
  const core = dashIdx === -1 ? beforeBuild : beforeBuild.slice(0, dashIdx);
  if (dashIdx !== -1) {
    const prerelease = beforeBuild.slice(dashIdx + 1);
    if (prerelease.length === 0) return false;
    for (const part of prerelease.split(".")) {
      if (!isSemverIdentChars(part)) return false;
      if (isAllDigits(part) && part.length > 1 && part.charCodeAt(0) === 48) {
        return false;
      }
    }
  }

  const coreParts = core.split(".");
  if (coreParts.length !== 3) return false;
  return (
    isSemverNumericId(coreParts[0] ?? "") &&
    isSemverNumericId(coreParts[1] ?? "") &&
    isSemverNumericId(coreParts[2] ?? "")
  );
}

function isMimeTokenChar(code: number): boolean {
  if (isAsciiAlphaNum(code)) return true;
  switch (code) {
    case 33: // !
    case 35: // #
    case 36: // $
    case 38: // &
    case 94: // ^
    case 95: // _
    case 46: // .
    case 43: // +
    case 45: // -
      return true;
    default:
      return false;
  }
}

function isMimeToken(text: string, maxLen: number): boolean {
  if (text.length === 0 || text.length > maxLen) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (!isMimeTokenChar(text.charCodeAt(i))) return false;
  }
  return true;
}

function isValidMimeParamSegment(segment: string): boolean {
  const trimmed = segment.trim();
  const eqIdx = trimmed.indexOf("=");
  if (eqIdx <= 0 || eqIdx === trimmed.length - 1) return false;
  const key = trimmed.slice(0, eqIdx);
  const val = trimmed.slice(eqIdx + 1);
  if (!isMimeToken(key, 127)) return false;
  if (val.charCodeAt(0) === 34) {
    if (val.length < 2 || val.charCodeAt(val.length - 1) !== 34) return false;
    for (let i = 1; i < val.length - 1; i += 1) {
      const code = val.charCodeAt(i);
      if (code < 32 || code === 127) return false;
      if (code === 92) {
        if (i + 1 >= val.length - 1) return false;
        i += 1;
      } else if (code === 34) {
        return false;
      }
    }
    return true;
  }
  return isMimeToken(val, 255);
}

function isValidMime(value: string): boolean {
  if (value.length < 3 || value.length > MAX_FORMAT_LEN) return false;
  const semiIdx = value.indexOf(";");
  const essence = semiIdx === -1 ? value : value.slice(0, semiIdx);
  const slashIdx = essence.indexOf("/");
  if (slashIdx <= 0 || essence.indexOf("/", slashIdx + 1) !== -1) return false;
  const typePart = essence.slice(0, slashIdx);
  const subtypePart = essence.slice(slashIdx + 1);
  if (!isMimeToken(typePart, 127) || !isMimeToken(subtypePart, 127)) return false;

  if (semiIdx === -1) return true;
  const paramStr = value.slice(semiIdx + 1);
  let start = 0;
  let inQuotes = false;
  for (let i = 0; i <= paramStr.length; i += 1) {
    if (i < paramStr.length) {
      const code = paramStr.charCodeAt(i);
      if (code === 92 && inQuotes) {
        i += 1;
        continue;
      }
      if (code === 34) {
        inQuotes = !inQuotes;
        continue;
      }
      if (code !== 59 || inQuotes) continue;
    }
    if (!isValidMimeParamSegment(paramStr.slice(start, i))) return false;
    start = i + 1;
  }
  return !inQuotes;
}

function isValidJson(value: string): boolean {
  if (value.length === 0 || value.length > MAX_JSON_LEN) return false;
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

function fnv1aHex(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Validates a string value against a supported deterministic format kind.
 * Returns `undefined` when `kind` is not recognized (K3 `"unknown"`).
 */
export function validateFormatValue(kind: string, value: string): boolean | undefined {
  if (!SUPPORTED_KINDS.has(kind)) return undefined;
  switch (kind as FormatKind) {
    case "email":
      return isValidEmail(value);
    case "uri":
      return isValidUri(value);
    case "uuid":
      return isValidUuid(value);
    case "semver":
      return isValidSemver(value);
    case "iso_date":
      return parseIsoDateParts(value) !== undefined;
    case "iso_datetime":
      return value.length >= 20 && parseStrictIsoTimestampMs(value) !== undefined;
    case "mime":
      return isValidMime(value);
    case "json":
      return isValidJson(value);
  }
}

function buildFactStep(
  id: string,
  sourceId: string,
  atom: FactAtom,
  truth: TruthValue
): DerivationStep {
  return {
    id,
    kind: "fact",
    sourceId,
    atom,
    truth,
    layer: "l1_global",
    evidenceGrade: "promoted"
  };
}

/** Resolves pure deterministic `format_valid(kind, value)` predicate assertions. */
export function resolveFormatValid(atom: FactAtom): readonly BuiltinAssertion[] {
  if (atom.predicate !== "format_valid" || atom.args.length !== 2) return [];
  const kindTerm = atom.args[0];
  const valueTerm = atom.args[1];
  if (
    kindTerm?.kind !== "literal" ||
    typeof kindTerm.value !== "string" ||
    valueTerm?.kind !== "literal" ||
    typeof valueTerm.value !== "string"
  ) {
    return [];
  }

  const valid = validateFormatValue(kindTerm.value, valueTerm.value);
  if (valid === undefined) return [];

  const truth: TruthValue = valid ? "true" : "false";
  const groundedAtom: FactAtom = {
    predicate: "format_valid",
    args: [kindTerm, valueTerm]
  };
  const sourceId = `compute:format_valid:${kindTerm.value}:${valueTerm.value.length}:${fnv1aHex(valueTerm.value)}`;
  return [
    {
      id: sourceId,
      atom: groundedAtom,
      truth,
      derivationStep: buildFactStep(`drv_${sourceId}`, sourceId, groundedAtom, truth)
    }
  ];
}
