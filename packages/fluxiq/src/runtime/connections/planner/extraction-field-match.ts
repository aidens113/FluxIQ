import type { GoalConstraintOperator, GoalFilterValueKind } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { extractTypedValues, lemmatizeToken, parseFormattedNumber } from "../grounding/index.ts";
import {
  getEquivalentFieldKeys,
  normalizeFieldKey,
  type FieldAliasIndex
} from "./constraints.ts";

/** Result returned by `resolveRecordFieldValue`. */
export type ResolvedRecordField = {
  readonly found: boolean;
  readonly key?: string;
  readonly value?: JsonValue;
};

const ADDRESS_SUFFIX_TOKENS: ReadonlySet<string> = new Set(["url", "href", "link", "src"]);
const ADDRESS_FIELD_TOKENS: ReadonlySet<string> = new Set([
  "url", "href", "link", "src", "uri", "address", "resource_ref", "source", "permalink"
]);
const NON_LABELED_METRIC_FIELDS: ReadonlySet<string> = new Set([
  "title", "name", "heading", "label", "description", "summary", "abstract", "body", "content",
  "text", "author", "by", "user", "username", "owner", "creator", "maintainer", "excerpt",
  "overview", "url", "href", "link", "src", "uri", "address", "resource_ref", "source",
  "permalink", "id", "identifier", "code", "slug", "status", "category", "type", "kind", "role",
  "tag", "tags", "version"
]);

const TRAILING_PAREN_RE = /\s*\([^)]*\)\s*$/;
const HTTP_ADDRESS_RE = /^https?:\/\/[^\s]+$/i;
const RELATIVE_ADDRESS_RE = /^\/[^\s]*$/;
const ACTION_ADDRESS_RE =
  /^(?:javascript:|mailto:|#)|^https?:\/\/[^/?#]+(?:\/(?:vote|upvote|downvote|hide|flag|report|login|logout|signin|signout|signup|register|reply|share|subscribe|unsubscribe|follow|unfollow|like|dislike|delete|remove|edit)(?:[/?#]|$)|[^#]*[?&](?:action|do|vote|hide|flag)=)/i;
const SHORT_NOISE_TOKEN_RE = /^(?:[a-z]|\d+)$/;
const LEADING_FORMATTED_NUMBER_RE =
  /^\s*[~≈]?\s*([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)([kKmMbBtT])?(?:\+|\b)/;
const LABELED_SEP_NUMBER_RE =
  /[:=#]\s*[~≈]?\s*([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)([kKmMbBtT])?(?:\+|\b)/;
const FORMATTED_NUM_SOURCE = "(\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)([kKmMbBtT])?\\+?";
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
const IDENTIFIER_FIELD_TOKENS: ReadonlySet<string> = new Set(["id", "identifier", "code"]);
const TITLE_FIELD_TOKENS: ReadonlySet<string> = new Set([
  "title", "name", "heading", "label", "subject"
]);
const HEADING_LEVEL_TOKEN_RE = /^h([1-6])$/;

const CREATOR_LABEL_MAX_CHARS = 60;
const PROSE_MIN_WORDS = 4;
const PROSE_MIN_CHARS = 24;
const DATE_PREFIX_MIN_TOKEN_LENGTH = 3;
const DATE_PREFIX_STEM_MIN_LENGTH = 4;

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
const NUMERIC_OPERATORS: ReadonlySet<GoalConstraintOperator> = new Set([
  "lt", "lte", "gt", "gte", "eq", "neq"
]);

const isPresentValue = (value: JsonValue | undefined): boolean =>
  value !== undefined && value !== null && !(typeof value === "string" && value.trim().length === 0);

function compactIdentifier(normalizedKey: string): string {
  return normalizedKey.replace(/_/g, "");
}

function tokenizeFieldKey(rawKey: string): readonly string[] {
  const normalized = normalizeFieldKey(rawKey);
  if (normalized.length === 0) return [];
  return normalized.split("_").filter((token) => token.length > 0);
}

function isAddressRequestedField(equivKeys: readonly string[]): boolean {
  for (const key of equivKeys) {
    if (ADDRESS_FIELD_TOKENS.has(key)) return true;
    const tokens = tokenizeFieldKey(key);
    const last = tokens[tokens.length - 1];
    if (last !== undefined && ADDRESS_FIELD_TOKENS.has(last)) return true;
  }
  return false;
}

function hasAddressSuffix(tokens: readonly string[]): boolean {
  const last = tokens[tokens.length - 1];
  return last !== undefined && ADDRESS_SUFFIX_TOKENS.has(last);
}

function isNonActionAddress(value: JsonValue): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return HTTP_ADDRESS_RE.test(trimmed) && !ACTION_ADDRESS_RE.test(trimmed);
}

function isActionAddress(value: JsonValue): boolean {
  if (typeof value !== "string") return false;
  return ACTION_ADDRESS_RE.test(value.trim());
}

function isAddressLikeValue(value: JsonValue): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  return (
    HTTP_ADDRESS_RE.test(trimmed) ||
    ACTION_ADDRESS_RE.test(trimmed) ||
    RELATIVE_ADDRESS_RE.test(trimmed)
  );
}

function isNonAddressString(value: JsonValue): value is string {
  if (typeof value !== "string") return false;
  return value.trim().length > 0 && !isAddressLikeValue(value);
}

function isNumericLikeString(trimmed: string): boolean {
  return PLAIN_FORMATTED_NUMBER_RE.test(trimmed) || !HAS_LETTER_RE.test(trimmed);
}

function normalizeComparisonText(text: string): string {
  return text.trim().replace(WHITESPACE_RUN_RE, " ").toLowerCase();
}

function isAllLinesKey(normalizedKey: string): boolean {
  return normalizedKey === "all_lines" || normalizedKey.endsWith("_all_lines");
}

function matchesFieldTokenSet(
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

function positionScore(endIndex: number, keyTokens: readonly string[]): number {
  if (endIndex === keyTokens.length) return 120;
  const trailing = keyTokens.slice(endIndex);
  if (trailing.every((token) => SHORT_NOISE_TOKEN_RE.test(token))) return 80;
  return Math.round((endIndex / keyTokens.length) * 50);
}

function scoreTokenizedEntry(
  keyTokens: readonly string[],
  keyLemmas: readonly string[],
  value: JsonValue,
  equivKeys: readonly string[],
  requestedIsAddress: boolean
): number {
  const keyEndsWithAddress = hasAddressSuffix(keyTokens);
  const valueIsAddress = isAddressLikeValue(value);
  if (keyEndsWithAddress && !requestedIsAddress && valueIsAddress) return -1;

  let bestScore = -1;
  for (let equivIndex = 0; equivIndex < equivKeys.length; equivIndex += 1) {
    const equiv = equivKeys[equivIndex];
    if (equiv === undefined) continue;
    const reqTokens = tokenizeFieldKey(equiv);
    if (reqTokens.length === 0) continue;
    const reqLemmas = reqTokens.map(lemmatizeToken);
    const isPrimary = equivIndex === 0;
    const aliasPenalty = isPrimary ? 0 : Math.min(20, equivIndex);

    // Contiguous exact or lemmatized token sequence match.
    if (reqTokens.length <= keyTokens.length) {
      for (let start = 0; start + reqTokens.length <= keyTokens.length; start += 1) {
        let allExact = true;
        let allMatch = true;
        for (let offset = 0; offset < reqTokens.length; offset += 1) {
          const keyToken = keyTokens[start + offset];
          const reqToken = reqTokens[offset];
          if (keyToken === reqToken) continue;
          allExact = false;
          if (keyLemmas[start + offset] !== reqLemmas[offset]) {
            allMatch = false;
            break;
          }
        }
        if (!allMatch) continue;
        const base = isPrimary ? (allExact ? 440 : 400) : allExact ? 320 : 290;
        const multiTokenBonus = (reqTokens.length - 1) * 40;
        const candidateScore =
          base + multiTokenBonus + positionScore(start + reqTokens.length, keyTokens) - aliasPenalty;
        if (candidateScore > bestScore) bestScore = candidateScore;
      }
    }

    // Prefix-of-token match for compound tokens (e.g. `titleline` matching `title`).
    if (reqTokens.length === 1) {
      const reqToken = reqTokens[0];
      if (reqToken !== undefined && reqToken.length >= 4) {
        for (let idx = 0; idx < keyTokens.length; idx += 1) {
          const keyToken = keyTokens[idx];
          if (keyToken === undefined || keyToken.length <= reqToken.length) continue;
          if (!keyToken.startsWith(reqToken)) continue;
          const base = isPrimary ? 340 : 200;
          const candidateScore = base + positionScore(idx + 1, keyTokens) - aliasPenalty;
          if (candidateScore > bestScore) bestScore = candidateScore;
        }
      }
    }
  }

  // Generic address-suffix match when an address/link field was requested without explicit alias match.
  if (bestScore < 0 && requestedIsAddress && keyEndsWithAddress) {
    bestScore = 150;
  }

  // Heading-level token fallback (e.g. `h1`..`h6`) when a title/heading field is requested.
  if (
    bestScore < 0 &&
    !requestedIsAddress &&
    typeof value === "string" &&
    !valueIsAddress &&
    matchesFieldTokenSet(equivKeys, TITLE_FIELD_TOKENS, TITLE_FIELD_TOKENS)
  ) {
    const allLinesPenalty = isAllLinesKey(keyTokens.join("_")) ? 40 : 0;
    for (let idx = 0; idx < keyTokens.length; idx += 1) {
      const keyToken = keyTokens[idx];
      if (keyToken === undefined) continue;
      const headingMatch = HEADING_LEVEL_TOKEN_RE.exec(keyToken);
      if (headingMatch === null) continue;
      const level = Number(headingMatch[1]);
      const candidateScore = 150 - level * 5 + positionScore(idx + 1, keyTokens) - allLinesPenalty;
      if (candidateScore > bestScore) bestScore = candidateScore;
    }
  }

  if (bestScore < 0) return -1;

  if (requestedIsAddress) {
    if (isNonActionAddress(value)) bestScore += 60;
    else if (isActionAddress(value)) bestScore -= 100;
    else if (!valueIsAddress) bestScore -= 120;
  } else if (valueIsAddress) {
    bestScore -= 100;
  }

  return bestScore;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchValueLabelInText(
  text: string,
  targetSingleLemmas: ReadonlySet<string>,
  multiTokenTargets: readonly (readonly string[])[]
): string | undefined {
  const trimmed = text.trim();
  if (trimmed.length === 0 || isAddressLikeValue(trimmed)) return undefined;

  // Check multi-token labels first (e.g. "3 quest points").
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

type IndexedRecordEntries = {
  readonly presentEntries: readonly (readonly [string, JsonValue])[];
  readonly rawEntries: ReadonlyMap<string, JsonValue>;
  readonly normalizedEntries: ReadonlyMap<string, { readonly key: string; readonly value: JsonValue }>;
  readonly normalizedValuesByKey: ReadonlyMap<string, readonly JsonValue[]>;
  readonly compactEntries: ReadonlyMap<string, { readonly key: string; readonly value: JsonValue }>;
};

function indexPresentRecordEntries(record: JsonObject): IndexedRecordEntries {
  const presentEntries: Array<readonly [string, JsonValue]> = [];
  const rawEntries = new Map<string, JsonValue>();
  const normalizedEntries = new Map<string, { readonly key: string; readonly value: JsonValue }>();
  const normalizedValuesByKey = new Map<string, JsonValue[]>();
  const compactEntries = new Map<string, { readonly key: string; readonly value: JsonValue }>();

  const pushNormalizedValue = (normKey: string, value: JsonValue): void => {
    if (normKey.length === 0) return;
    let bucket = normalizedValuesByKey.get(normKey);
    if (bucket === undefined) {
      bucket = [];
      normalizedValuesByKey.set(normKey, bucket);
    }
    bucket.push(value);
  };

  for (const [key, value] of Object.entries(record)) {
    if (!isPresentValue(value)) continue;
    presentEntries.push([key, value]);
    rawEntries.set(key, value);
    const norm = normalizeFieldKey(key);
    if (norm.length > 0 && !normalizedEntries.has(norm)) {
      normalizedEntries.set(norm, { key, value });
    }
    pushNormalizedValue(norm, value);
    const compact = compactIdentifier(norm);
    if (compact.length > 0 && !compactEntries.has(compact)) {
      compactEntries.set(compact, { key, value });
    }
    const stripped = normalizeFieldKey(key.replace(TRAILING_PAREN_RE, ""));
    if (stripped.length > 0 && stripped !== norm) {
      if (!normalizedEntries.has(stripped)) {
        normalizedEntries.set(stripped, { key, value });
      }
      pushNormalizedValue(stripped, value);
    }
    const strippedCompact = compactIdentifier(stripped);
    if (strippedCompact.length > 0 && !compactEntries.has(strippedCompact)) {
      compactEntries.set(strippedCompact, { key, value });
    }
  }

  return { presentEntries, rawEntries, normalizedEntries, normalizedValuesByKey, compactEntries };
}

function resolveTiers2And3(
  indexed: IndexedRecordEntries,
  equivKeys: readonly string[],
  requestedIsAddress: boolean
): ResolvedRecordField {
  // Tier 2: Normalized snake_case and compact identifier match across equivalent keys/aliases.
  for (const equiv of equivKeys) {
    const match = indexed.normalizedEntries.get(equiv);
    if (match !== undefined) return { found: true, key: match.key, value: match.value };
  }
  for (const equiv of equivKeys) {
    const match = indexed.compactEntries.get(compactIdentifier(equiv));
    if (match !== undefined) return { found: true, key: match.key, value: match.value };
  }

  // Tier 3: Tokenized raw-key match with suffix preference and address-suffix guard.
  let bestEntry: { readonly key: string; readonly value: JsonValue; readonly score: number } | undefined;
  for (const [key, value] of indexed.presentEntries) {
    const keyTokens = tokenizeFieldKey(key);
    if (keyTokens.length === 0) continue;
    const keyLemmas = keyTokens.map(lemmatizeToken);
    const score = scoreTokenizedEntry(keyTokens, keyLemmas, value, equivKeys, requestedIsAddress);
    if (score > 0 && (bestEntry === undefined || score > bestEntry.score)) {
      bestEntry = { key, value, score };
    }
  }
  if (bestEntry !== undefined) {
    return { found: true, key: bestEntry.key, value: bestEntry.value };
  }
  return { found: false };
}

function resolvePrimaryTitle(
  record: JsonObject,
  indexed: IndexedRecordEntries,
  aliasIndex?: FieldAliasIndex
): { readonly key: string; readonly normText: string } | undefined {
  for (const probe of ["title", "name"] as const) {
    if (Object.hasOwn(record, probe)) {
      const direct = record[probe];
      if (typeof direct === "string" && isPresentValue(direct)) {
        return { key: probe, normText: normalizeComparisonText(direct) };
      }
    }
    const probeEquiv = getEquivalentFieldKeys(probe, aliasIndex);
    const resolved = resolveTiers2And3(indexed, probeEquiv, false);
    if (resolved.found && resolved.key !== undefined && typeof resolved.value === "string") {
      return { key: resolved.key, normText: normalizeComparisonText(resolved.value) };
    }
  }
  return undefined;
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
  equivKeys: readonly string[]
): ResolvedRecordField {
  if (!matchesFieldTokenSet(equivKeys, CREATOR_FIELD_TOKENS, CREATOR_SUFFIX_TOKENS)) {
    return { found: false };
  }
  for (const [key, value] of indexed.presentEntries) {
    if (!isNonAddressString(value)) continue;
    const trimmed = value.trim();
    if (trimmed.length < 1 || trimmed.length > CREATOR_LABEL_MAX_CHARS) continue;
    if (isNumericLikeString(trimmed)) continue;
    if (hasCompanionProfileAddress(key, indexed)) {
      return { found: true, key, value };
    }
  }
  return { found: false };
}

function resolveByProseColumnFallback(
  record: JsonObject,
  indexed: IndexedRecordEntries,
  equivKeys: readonly string[],
  aliasIndex?: FieldAliasIndex
): ResolvedRecordField {
  if (!matchesFieldTokenSet(equivKeys, PROSE_FIELD_TOKENS, PROSE_FIELD_TOKENS)) {
    return { found: false };
  }

  const primaryTitle = resolvePrimaryTitle(record, indexed, aliasIndex);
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
    if (trimmed.length < PROSE_MIN_CHARS || isNumericLikeString(trimmed)) continue;
    const wordCount = trimmed.split(WORD_SPLIT_RE).filter((word) => HAS_ALNUM_RE.test(word)).length;
    if (wordCount < PROSE_MIN_WORDS) continue;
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
    if (hasBase && candidate.allLines && primaryTitle !== undefined && candidate.normText.includes(primaryTitle.normText)) {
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

function countDatePrefixHits(text: string, prefixTokens: readonly string[]): number {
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
      (token.length >= DATE_PREFIX_STEM_MIN_LENGTH && words.some((word) => word.startsWith(token)))
    ) {
      hits += 1;
    }
  }
  return hits;
}

function resolveByDateValueFallback(
  record: JsonObject,
  indexed: IndexedRecordEntries,
  field: string,
  equivKeys: readonly string[],
  aliasIndex?: FieldAliasIndex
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
    (token) => token.length >= DATE_PREFIX_MIN_TOKEN_LENGTH && !GENERIC_DATE_TOKENS.has(token)
  );
  const primaryTitle = resolvePrimaryTitle(record, indexed, aliasIndex);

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
    const prefixHits = countDatePrefixHits(trimmed, prefixTokens);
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

/**
 * Resolves a field value on a record using a deterministic 4-tier domain-neutral matcher:
 * 1. Exact record key match.
 * 2. Normalized identifier match (snake_case, parenthetical-stripped, and compact alphanumeric across aliases).
 * 3. Tokenized raw-key match preferring suffix/trailing matches, guarded against address-suffix false positives.
 * 4. Domain-neutral value/companion fallbacks (address, profile creator, prose summary, date/year,
 *    structured identifier, and `<number> <label>` metric fallback).
 */
export function resolveRecordFieldValue(
  record: JsonObject,
  field: string,
  aliasIndex?: FieldAliasIndex
): ResolvedRecordField {
  // Tier 1: Exact key match.
  if (Object.hasOwn(record, field)) {
    const direct = record[field];
    if (direct !== undefined && isPresentValue(direct)) {
      return { found: true, key: field, value: direct };
    }
  }

  const indexed = indexPresentRecordEntries(record);
  if (indexed.presentEntries.length === 0) return { found: false };

  const equivKeys = getEquivalentFieldKeys(field, aliasIndex);
  const requestedIsAddress = isAddressRequestedField(equivKeys);

  // Tiers 2 & 3: Normalized/compact identifier and tokenized key matching.
  const directTierMatch = resolveTiers2And3(indexed, equivKeys, requestedIsAddress);
  if (directTierMatch.found) return directTierMatch;

  // Tier 4a: Non-action address fallback for requested address fields.
  if (requestedIsAddress) {
    for (const [key, value] of indexed.presentEntries) {
      if (isNonActionAddress(value)) {
        return { found: true, key, value: value.trim() };
      }
    }
    return { found: false };
  }

  // Tier 4b: Companion-profile creator/author fallback.
  const creatorMatch = resolveByCreatorProfileFallback(indexed, equivKeys);
  if (creatorMatch.found) return creatorMatch;

  // Tier 4c: Prose-column fallback for summary/description/abstract fields.
  const proseMatch = resolveByProseColumnFallback(record, indexed, equivKeys, aliasIndex);
  if (proseMatch.found) return proseMatch;

  // Tier 4d: Date-value fallback for date/timestamp fields.
  const dateMatch = resolveByDateValueFallback(record, indexed, field, equivKeys, aliasIndex);
  if (dateMatch.found) return dateMatch;

  // Tier 4e: Structured-identifier fallback for identifier/code fields.
  const identifierMatch = resolveByStructuredIdentifierFallback(indexed, equivKeys);
  if (identifierMatch.found) return identifierMatch;

  // Tier 4f: Value-label fallback (`<number> <field-or-alias>`).
  return resolveByValueLabelFallback(indexed.presentEntries, equivKeys);
}

/**
 * Extracts a clean finite number from labeled or formatted strings (including `k`/`m`/`b`/`t`
 * abbreviations and trailing `+` markers) when evaluating numeric filter predicates, without
 * altering dates, durations, or unit-qualified typed values already handled downstream.
 */
export function normalizeNumericValueForPredicate(
  value: JsonValue,
  predicate: {
    readonly operator: GoalConstraintOperator;
    readonly unit?: string | undefined;
    readonly valueKind?: GoalFilterValueKind | undefined;
  },
  expected: JsonValue
): JsonValue {
  if (typeof value !== "string") return value;
  if (!NUMERIC_OPERATORS.has(predicate.operator)) return value;
  if (predicate.valueKind === "date" || predicate.valueKind === "duration" || predicate.valueKind === "text") {
    return value;
  }
  if (predicate.unit !== undefined && predicate.unit.length > 0) return value;
  if (typeof expected !== "number" && predicate.valueKind !== "number") return value;

  const trimmed = value.trim();
  if (trimmed.length === 0) return value;

  const extracted = extractTypedValues(trimmed);
  if (
    extracted.dates.length > 0 ||
    extracted.dateTimes.length > 0 ||
    extracted.relativeTimes.length > 0 ||
    extracted.durations.length > 0 ||
    extracted.currencies.length > 0 ||
    extracted.ratings.length > 0 ||
    extracted.percents.length > 0 ||
    extracted.metrics.length > 0 ||
    extracted.counts.length > 0 ||
    extracted.abbreviatedNumbers.length > 0
  ) {
    return value;
  }

  const leading = LEADING_FORMATTED_NUMBER_RE.exec(trimmed);
  if (leading !== null && leading[1] !== undefined) {
    const parsed = parseFormattedNumber(leading[1], leading[2]);
    if (Number.isFinite(parsed)) return parsed;
  }

  const labeled = LABELED_SEP_NUMBER_RE.exec(trimmed);
  if (labeled !== null && labeled[1] !== undefined) {
    const parsed = parseFormattedNumber(labeled[1], labeled[2]);
    if (Number.isFinite(parsed)) return parsed;
  }

  return value;
}
