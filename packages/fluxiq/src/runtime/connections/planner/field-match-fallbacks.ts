import type { JsonValue } from "@fluxiq/contracts/core";
import { extractTypedValues, lemmatizeToken } from "../grounding/index.ts";
import { normalizeFieldKey } from "./constraints.ts";

/** Result returned by `resolveRecordFieldValue`. */
export type ResolvedRecordField = {
  readonly found: boolean;
  readonly key?: string;
  readonly value?: JsonValue;
};

/** Pre-indexed present entries for one candidate record. */
export type IndexedRecordEntries = {
  readonly presentEntries: readonly (readonly [string, JsonValue])[];
  readonly rawEntries: ReadonlyMap<string, JsonValue>;
  readonly normalizedEntries: ReadonlyMap<string, { readonly key: string; readonly value: JsonValue }>;
  readonly normalizedValuesByKey: ReadonlyMap<string, readonly JsonValue[]>;
  readonly compactEntries: ReadonlyMap<string, { readonly key: string; readonly value: JsonValue }>;
};

/** Primary title/name key and normalized comparison text resolved for a record. */
export type PrimaryTitleMatch = {
  readonly key: string;
  readonly normText: string;
};

/** Threshold configuration supplied by `extraction-field-match.ts` for Tier-4 fallbacks. */
export type FallbackThresholds = {
  readonly creatorLabelMaxChars: number;
  readonly proseMinWords: number;
  readonly proseMinChars: number;
  readonly datePrefixMinTokenLength: number;
  readonly datePrefixStemMinLength: number;
};

export const ADDRESS_SUFFIX_TOKENS: ReadonlySet<string> = new Set(["url", "href", "link", "src"]);
export const TRAILING_PAREN_RE = /\s*\([^)]*\)\s*$/;

const HTTP_ADDRESS_RE = /^https?:\/\/[^\s]+$/i;
const RELATIVE_ADDRESS_RE = /^\/[^\s]*$/;
const ACTION_ADDRESS_RE =
  /^(?:javascript:|mailto:|#)|^https?:\/\/[^/?#]+(?:\/(?:vote|upvote|downvote|hide|flag|report|login|logout|signin|signout|signup|register|reply|share|subscribe|unsubscribe|follow|unfollow|like|dislike|delete|remove|edit)(?:[/?#]|$)|[^#]*[?&](?:action|do|vote|hide|flag)=)/i;
const FORMATTED_NUM_SOURCE = "(\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)([kKmMbBtT])?\\+?";

const NON_LABELED_METRIC_FIELDS: ReadonlySet<string> = new Set([
  "title", "name", "heading", "label", "description", "summary", "abstract", "body", "content",
  "text", "author", "by", "user", "username", "owner", "creator", "maintainer", "excerpt",
  "overview", "url", "href", "link", "src", "uri", "address", "resource_ref", "source",
  "permalink", "id", "identifier", "code", "slug", "status", "category", "type", "kind", "role",
  "tag", "tags", "version"
]);
const CREATOR_FIELD_TOKENS: ReadonlySet<string> = new Set([
  "author", "owner", "creator", "user", "username", "maintainer", "by"
]);
const CREATOR_SUFFIX_TOKENS: ReadonlySet<string> = new Set([
  "author", "owner", "creator", "user", "username", "maintainer"
]);
const PROSE_FIELD_TOKENS: ReadonlySet<string> = new Set([
  "description", "summary", "abstract", "excerpt", "overview"
]);
const DATE_FIELD_TOKENS: ReadonlySet<string> = new Set([
  "date", "published_at", "submitted_date", "release_date", "launch_date",
  "first_published", "created_at", "updated_at"
]);
const GENERIC_DATE_TOKENS: ReadonlySet<string> = new Set([
  "date", "at", "on", "time", "timestamp", "year"
]);
const DURATION_FIELD_TOKENS: ReadonlySet<string> = new Set([
  "duration", "runtime", "elapsed", "length"
]);
const IDENTIFIER_FIELD_TOKENS: ReadonlySet<string> = new Set(["id", "identifier", "code"]);

const HAS_LETTER_RE = /\p{L}/u;
const HAS_ALNUM_RE = /[\p{L}\p{N}]/u;
const WHITESPACE_RUN_RE = /\s+/g;
const WORD_SPLIT_RE = /\s+/;
const DATE_TEXT_WORD_RE = /[a-z]+/g;
const PLAIN_FORMATTED_NUMBER_RE =
  /^[~≈$€£¥+-]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s*[kKmMbBtT%])?\+?$/;
const PROFILE_PATH_RE =
  /\/(?:users?(?:[/?#]|$)|authors?(?:[/?#]|$)|profiles?(?:[/?#]|$)|people\/|u\/|@[^/?#\s]+)/i;
const MONTH_NAME_DATE_RE =
  /\b(?:\d{1,2}(?:st|nd|rd|th)?(?:\s+of)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?(?:\s*,?\s*\d{4})?|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(?:\d{1,2}(?:st|nd|rd|th)?(?:\s*,?\s*\d{4})?|\d{4}))\b/i;
const STANDALONE_YEAR_RE = /^(?:19\d{2}|20\d{2})$/;
const EMBEDDED_YEAR_RE = /\b(?:19\d{2}|20\d{2})\b/;
const STRUCTURED_ID_RE = /^[a-zA-Z][a-zA-Z0-9._-]{1,20}[:#/-]\d[\w.-]{1,30}$/;

export function tokenizeFieldKey(rawKey: string): readonly string[] {
  const normalized = normalizeFieldKey(rawKey);
  if (normalized.length === 0) return [];
  return normalized.split("_").filter((token) => token.length > 0);
}

export function isNonActionAddress(value: JsonValue): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return HTTP_ADDRESS_RE.test(trimmed) && !ACTION_ADDRESS_RE.test(trimmed);
}

export function isActionAddress(value: JsonValue): boolean {
  if (typeof value !== "string") return false;
  return ACTION_ADDRESS_RE.test(value.trim());
}

export function isAddressLikeValue(value: JsonValue): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  return (
    HTTP_ADDRESS_RE.test(trimmed) ||
    ACTION_ADDRESS_RE.test(trimmed) ||
    RELATIVE_ADDRESS_RE.test(trimmed)
  );
}

export function isNonAddressString(value: JsonValue): value is string {
  if (typeof value !== "string") return false;
  return value.trim().length > 0 && !isAddressLikeValue(value);
}

export function normalizeComparisonText(text: string): string {
  return text.trim().replace(WHITESPACE_RUN_RE, " ").toLowerCase();
}

export function isAllLinesKey(normalizedKey: string): boolean {
  return normalizedKey === "all_lines" || normalizedKey.endsWith("_all_lines");
}

export function matchesFieldTokenSet(
  equivKeys: readonly string[],
  exactTokens: ReadonlySet<string>,
  suffixTokens?: ReadonlySet<string>
): boolean {
  for (const key of equivKeys) {
    if (exactTokens.has(key)) return true;
    if (suffixTokens !== undefined) {
      const tokens = tokenizeFieldKey(key);
      const last = tokens[tokens.length - 1];
      if (last !== undefined && suffixTokens.has(last)) return true;
    }
  }
  return false;
}

function isNumericLikeString(trimmed: string): boolean {
  return PLAIN_FORMATTED_NUMBER_RE.test(trimmed) || !HAS_LETTER_RE.test(trimmed);
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isProfileAddress(value: JsonValue | undefined): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length === 0 || isActionAddress(trimmed)) return false;
  return PROFILE_PATH_RE.test(trimmed);
}

function hasCompanionProfileAddress(key: string, indexed: IndexedRecordEntries): boolean {
  const normBase = normalizeFieldKey(key);
  const strippedBase = normalizeFieldKey(key.replace(TRAILING_PAREN_RE, ""));
  for (const suffix of ADDRESS_SUFFIX_TOKENS) {
    if (isProfileAddress(indexed.rawEntries.get(`${key}_${suffix}`))) return true;
    if (normBase.length > 0) {
      const candidates = indexed.normalizedValuesByKey.get(`${normBase}_${suffix}`);
      if (candidates !== undefined && candidates.some(isProfileAddress)) return true;
    }
    if (strippedBase.length > 0 && strippedBase !== normBase) {
      const strippedCandidates = indexed.normalizedValuesByKey.get(`${strippedBase}_${suffix}`);
      if (strippedCandidates !== undefined && strippedCandidates.some(isProfileAddress)) return true;
    }
  }
  return false;
}

function resolveByCreatorProfileFallback(
  indexed: IndexedRecordEntries,
  equivKeys: readonly string[],
  thresholds: FallbackThresholds
): ResolvedRecordField {
  if (!matchesFieldTokenSet(equivKeys, CREATOR_FIELD_TOKENS, CREATOR_SUFFIX_TOKENS)) {
    return { found: false };
  }
  for (const [key, value] of indexed.presentEntries) {
    if (!isNonAddressString(value)) continue;
    const trimmed = value.trim();
    if (trimmed.length > thresholds.creatorLabelMaxChars) continue;
    if (isNumericLikeString(trimmed)) continue;
    if (hasCompanionProfileAddress(key, indexed)) {
      return { found: true, key, value };
    }
  }
  return { found: false };
}

function resolveByProseColumnFallback(
  indexed: IndexedRecordEntries,
  equivKeys: readonly string[],
  getPrimaryTitle: () => PrimaryTitleMatch | undefined,
  thresholds: FallbackThresholds
): ResolvedRecordField {
  if (!matchesFieldTokenSet(equivKeys, PROSE_FIELD_TOKENS, PROSE_FIELD_TOKENS)) {
    return { found: false };
  }

  const primaryTitle = getPrimaryTitle();
  const candidates: Array<{
    readonly key: string;
    readonly value: string;
    readonly normText: string;
    readonly trimmedLength: number;
    readonly tokenCount: number;
    readonly allLines: boolean;
  }> = [];

  for (const [key, value] of indexed.presentEntries) {
    if (!isNonAddressString(value)) continue;
    const trimmed = value.trim();
    if (trimmed.length < thresholds.proseMinChars || isNumericLikeString(trimmed)) continue;
    const wordCount = trimmed.split(WORD_SPLIT_RE).filter((word) => HAS_ALNUM_RE.test(word)).length;
    if (wordCount < thresholds.proseMinWords) continue;
    const normText = normalizeComparisonText(trimmed);
    if (primaryTitle !== undefined && (key === primaryTitle.key || normText === primaryTitle.normText)) {
      continue;
    }
    candidates.push({
      key,
      value,
      normText,
      trimmedLength: trimmed.length,
      tokenCount: tokenizeFieldKey(key).length,
      allLines: isAllLinesKey(normalizeFieldKey(key))
    });
  }
  if (candidates.length === 0) return { found: false };

  const hasBase = candidates.some((candidate) => !candidate.allLines);
  const preferKey = (a: (typeof candidates)[number], b: (typeof candidates)[number]): boolean =>
    (b.allLines && !a.allLines) ||
    (b.allLines === a.allLines &&
      (a.tokenCount < b.tokenCount || (a.tokenCount === b.tokenCount && a.key.length < b.key.length)));

  const bestByText = new Map<string, (typeof candidates)[number]>();
  for (const candidate of candidates) {
    if (
      hasBase &&
      candidate.allLines &&
      primaryTitle !== undefined &&
      candidate.normText.includes(primaryTitle.normText)
    ) {
      continue;
    }
    const existing = bestByText.get(candidate.normText);
    if (existing === undefined || preferKey(candidate, existing)) {
      bestByText.set(candidate.normText, candidate);
    }
  }

  let best: (typeof candidates)[number] | undefined;
  for (const candidate of bestByText.values()) {
    if (
      best === undefined ||
      candidate.trimmedLength > best.trimmedLength ||
      (candidate.trimmedLength === best.trimmedLength && preferKey(candidate, best))
    ) {
      best = candidate;
    }
  }
  return best !== undefined ? { found: true, key: best.key, value: best.value } : { found: false };
}

function countDatePrefixHits(
  text: string,
  prefixTokens: readonly string[],
  stemMinLength: number
): number {
  if (prefixTokens.length === 0) return 0;
  const words = text.toLowerCase().match(DATE_TEXT_WORD_RE);
  if (words === null || words.length === 0) return 0;
  const wordSet = new Set(words);
  const wordLemmas = new Set(words.map(lemmatizeToken));
  let hits = 0;
  for (const token of prefixTokens) {
    const lemma = lemmatizeToken(token);
    if (
      wordSet.has(token) ||
      wordLemmas.has(lemma) ||
      (token.length >= stemMinLength && words.some((word) => word.startsWith(token)))
    ) {
      hits += 1;
    }
  }
  return hits;
}

function resolveByDateValueFallback(
  indexed: IndexedRecordEntries,
  field: string,
  equivKeys: readonly string[],
  getPrimaryTitle: () => PrimaryTitleMatch | undefined,
  thresholds: FallbackThresholds
): ResolvedRecordField {
  const normalizedField = normalizeFieldKey(field);
  const fieldTokens = tokenizeFieldKey(field);
  const allowYearFallback =
    normalizedField === "first_published" ||
    normalizedField.includes("first_published") ||
    fieldTokens.includes("year");

  if (!matchesFieldTokenSet(equivKeys, DATE_FIELD_TOKENS, DATE_FIELD_TOKENS) && !allowYearFallback) {
    return { found: false };
  }

  const prefixTokens = fieldTokens.filter(
    (token) => token.length >= thresholds.datePrefixMinTokenLength && !GENERIC_DATE_TOKENS.has(token)
  );
  const primaryTitle = getPrimaryTitle();

  let best:
    | { readonly key: string; readonly value: string; readonly score: number; readonly length: number }
    | undefined;

  for (const [key, value] of indexed.presentEntries) {
    if (!isNonAddressString(value)) continue;
    const trimmed = value.trim();
    const extracted = extractTypedValues(trimmed);
    let baseScore = 0;
    if (extracted.dates.length > 0 || extracted.dateTimes.length > 0) {
      baseScore = 110;
    } else if (MONTH_NAME_DATE_RE.test(trimmed)) {
      baseScore = 95;
    } else if (allowYearFallback && STANDALONE_YEAR_RE.test(trimmed)) {
      baseScore = 60;
    } else if (allowYearFallback && EMBEDDED_YEAR_RE.test(trimmed)) {
      baseScore = 30;
    }
    if (baseScore === 0) continue;

    const normKey = normalizeFieldKey(key);
    const prefixHits = countDatePrefixHits(trimmed, prefixTokens, thresholds.datePrefixStemMinLength);
    let score = baseScore + prefixHits * 200;
    if (!isAllLinesKey(normKey)) score += 20;
    if (
      primaryTitle !== undefined &&
      (key === primaryTitle.key || normalizeComparisonText(trimmed) === primaryTitle.normText)
    ) {
      score -= 50;
    }
    if (score <= 0) continue;

    if (
      best === undefined ||
      score > best.score ||
      (score === best.score && trimmed.length < best.length)
    ) {
      best = { key, value, score, length: trimmed.length };
    }
  }

  return best !== undefined ? { found: true, key: best.key, value: best.value } : { found: false };
}

function resolveByDurationValueFallback(
  indexed: IndexedRecordEntries,
  equivKeys: readonly string[],
  getPrimaryTitle: () => PrimaryTitleMatch | undefined
): ResolvedRecordField {
  if (!matchesFieldTokenSet(equivKeys, DURATION_FIELD_TOKENS, DURATION_FIELD_TOKENS)) {
    return { found: false };
  }

  const primaryTitle = getPrimaryTitle();
  let fallbackMatch: { readonly key: string; readonly value: string } | undefined;

  for (const [key, value] of indexed.presentEntries) {
    if (!isNonAddressString(value)) continue;
    const firstDuration = extractTypedValues(value.trim()).durations[0];
    if (firstDuration === undefined) continue;

    const normKey = normalizeFieldKey(key);
    const isTitleEntry =
      primaryTitle !== undefined &&
      (key === primaryTitle.key || normalizeComparisonText(value) === primaryTitle.normText);
    if (!isAllLinesKey(normKey) && !isTitleEntry) {
      return { found: true, key, value: firstDuration.raw };
    }
    if (fallbackMatch === undefined) {
      fallbackMatch = { key, value: firstDuration.raw };
    }
  }

  return fallbackMatch !== undefined
    ? { found: true, key: fallbackMatch.key, value: fallbackMatch.value }
    : { found: false };
}

function resolveByStructuredIdentifierFallback(
  indexed: IndexedRecordEntries,
  equivKeys: readonly string[]
): ResolvedRecordField {
  if (!matchesFieldTokenSet(equivKeys, IDENTIFIER_FIELD_TOKENS, IDENTIFIER_FIELD_TOKENS)) {
    return { found: false };
  }

  let fallbackAllLines: { readonly key: string; readonly value: string } | undefined;
  for (const [key, value] of indexed.presentEntries) {
    if (!isNonAddressString(value)) continue;
    const trimmed = value.trim();
    if (!STRUCTURED_ID_RE.test(trimmed)) continue;
    if (!isAllLinesKey(normalizeFieldKey(key))) {
      return { found: true, key, value: trimmed };
    }
    if (fallbackAllLines === undefined) {
      fallbackAllLines = { key, value: trimmed };
    }
  }
  return fallbackAllLines !== undefined
    ? { found: true, key: fallbackAllLines.key, value: fallbackAllLines.value }
    : { found: false };
}

function matchValueLabelInText(
  text: string,
  targetSingleLemmas: ReadonlySet<string>,
  multiTokenTargets: readonly (readonly string[])[]
): string | undefined {
  const trimmed = text.trim();
  if (trimmed.length === 0 || isAddressLikeValue(trimmed)) return undefined;

  for (const tokens of multiTokenTargets) {
    const lastToken = tokens[tokens.length - 1];
    if (lastToken === undefined) continue;
    const prefixParts = tokens.slice(0, -1).map(escapeRegExp);
    const lastEscaped = escapeRegExp(lastToken);
    const labelExpr = [...prefixParts, `${lastEscaped}s?`].join("[\\s_-]+");
    const multiRe = new RegExp(`(?<![\\w.-])${FORMATTED_NUM_SOURCE}\\s+${labelExpr}\\b`, "i");
    const match = multiRe.exec(trimmed);
    if (match !== null) return match[0];
  }

  const extracted = extractTypedValues(trimmed);
  for (const metric of extracted.metrics) {
    if (targetSingleLemmas.has(metric.unit)) return metric.raw;
  }
  for (const count of extracted.counts) {
    if (targetSingleLemmas.has(count.unit)) return count.raw;
  }
  if (targetSingleLemmas.has("star") || targetSingleLemmas.has("rating")) {
    const rating = extracted.ratings[0];
    if (rating !== undefined) return rating.raw;
  }
  return undefined;
}

function resolveByValueLabelFallback(
  presentEntries: readonly (readonly [string, JsonValue])[],
  equivKeys: readonly string[]
): ResolvedRecordField {
  const normalizedPrimary = equivKeys[0];
  if (normalizedPrimary === undefined || NON_LABELED_METRIC_FIELDS.has(normalizedPrimary)) {
    return { found: false };
  }

  const targetSingleLemmas = new Set<string>();
  const multiTokenTargets: (readonly string[])[] = [];
  for (const key of equivKeys) {
    if (NON_LABELED_METRIC_FIELDS.has(key)) continue;
    const tokens = tokenizeFieldKey(key);
    if (tokens.length === 1 && tokens[0] !== undefined) {
      targetSingleLemmas.add(tokens[0]);
      targetSingleLemmas.add(lemmatizeToken(tokens[0]));
    } else if (tokens.length > 1) {
      multiTokenTargets.push(tokens.map(lemmatizeToken));
    }
  }
  if (targetSingleLemmas.size === 0 && multiTokenTargets.length === 0) {
    return { found: false };
  }

  for (const [key, value] of presentEntries) {
    if (typeof value !== "string") continue;
    if (isAddressLikeValue(value)) continue;
    const matched = matchValueLabelInText(value, targetSingleLemmas, multiTokenTargets);
    if (matched !== undefined) {
      return { found: true, key, value: matched };
    }
  }
  return { found: false };
}

/**
 * Runs Tier-4 domain-neutral value/companion fallbacks in deterministic priority order:
 * creator profile, prose summary, date/year, duration, structured identifier, and metric value-label.
 */
export function resolveTier4FieldFallback(
  indexed: IndexedRecordEntries,
  field: string,
  equivKeys: readonly string[],
  getPrimaryTitle: () => PrimaryTitleMatch | undefined,
  thresholds: FallbackThresholds
): ResolvedRecordField {
  const creatorMatch = resolveByCreatorProfileFallback(indexed, equivKeys, thresholds);
  if (creatorMatch.found) return creatorMatch;

  const proseMatch = resolveByProseColumnFallback(indexed, equivKeys, getPrimaryTitle, thresholds);
  if (proseMatch.found) return proseMatch;

  const dateMatch = resolveByDateValueFallback(indexed, field, equivKeys, getPrimaryTitle, thresholds);
  if (dateMatch.found) return dateMatch;

  const durationMatch = resolveByDurationValueFallback(indexed, equivKeys, getPrimaryTitle);
  if (durationMatch.found) return durationMatch;

  const identifierMatch = resolveByStructuredIdentifierFallback(indexed, equivKeys);
  if (identifierMatch.found) return identifierMatch;

  return resolveByValueLabelFallback(indexed.presentEntries, equivKeys);
}
