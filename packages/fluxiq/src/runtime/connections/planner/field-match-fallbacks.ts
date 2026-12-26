import type { JsonValue } from "@fluxiq/contracts/core";
import { extractTypedValues, lemmatizeToken } from "../grounding/index.ts";
import { normalizeFieldKey } from "./constraints.ts";
import { resolveByAvailabilityValueFallback, scoreStandaloneCountValue } from "./field-match-extras.ts";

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
  "title", "name", "heading", "label", "description", "summary", "abstract", "synopsis",
  "rationale", "citation", "reason", "motivation", "body",
  "content", "text", "author", "by", "user", "username", "owner", "creator", "maintainer",
  "publisher", "contributor", "editor", "reporter", "writer", "excerpt", "overview", "url",
  "href", "link", "src", "uri", "address", "resource_ref", "source", "permalink", "id",
  "identifier", "code", "slug", "status", "category", "type", "kind", "role", "tag", "tags",
  "version", "ver", "semver", "number", "num", "no"
]);
const CREATOR_SUFFIX_TOKENS: ReadonlySet<string> = new Set([
  "author", "owner", "creator", "user", "username", "maintainer",
  "publisher", "contributor", "editor", "reporter", "writer"
]);
const CREATOR_FIELD_TOKENS: ReadonlySet<string> = new Set([...CREATOR_SUFFIX_TOKENS, "by"]);
const AGENTIVE_BY_PREFIX_TOKENS: ReadonlySet<string> = new Set(
  "posted post written write authored author published publish submitted submit created create edited edit maintained maintain reported report reviewed review shared share discovered discover built build developed develop contributed contribute sent send uploaded upload founded found directed direct composed compose translated translate curated curate pinned pin commented comment replied reply answered answer asked ask started start opened open closed close merged merge committed commit pushed push released release made make produced produce designed design illustrated illustrate photographed narrated hosted presented".split(" ")
);
const PROSE_FIELD_TOKENS: ReadonlySet<string> = new Set([
  "description", "summary", "abstract", "excerpt", "overview", "synopsis",
  "rationale", "citation", "reason", "motivation"
]);
const COUNT_FALLBACK_FIELD_TOKENS: ReadonlySet<string> = new Set(
  "downloads download views view stars star reviews review upvotes upvote votes vote installs install followers follower likes like forks fork subscribers subscriber watchers watcher".split(" ")
);
const NON_COUNT_KEY_TOKENS: ReadonlySet<string> = new Set(
  "price cost salary budget revenue size weight width height length duration time date year age id code version ver semver rank rating title heading h1 h2 h3 h4 h5 h6".split(" ")
);
const DATE_FIELD_TOKENS: ReadonlySet<string> = new Set([
  "date", "published", "publish", "published_at", "submitted", "submitted_date",
  "released", "release", "release_date", "launch_date", "first_published",
  "created", "created_at", "updated", "updated_at", "announced"
]);
const GENERIC_DATE_TOKENS: ReadonlySet<string> = new Set([
  "date", "at", "on", "time", "timestamp", "year"
]);
const DURATION_FIELD_TOKENS: ReadonlySet<string> = new Set([
  "duration", "runtime", "elapsed", "length"
]);
const IDENTIFIER_FIELD_TOKENS: ReadonlySet<string> = new Set(["id", "identifier", "code"]);
const NUMBER_ID_SUFFIX_TOKENS: ReadonlySet<string> = new Set(["number", "num", "no"]);
const VERSION_FIELD_TOKENS: ReadonlySet<string> = new Set(["version", "ver", "semver"]);
const TITLE_FALLBACK_FIELD_TOKENS: ReadonlySet<string> = new Set(
  "title name heading label subject path term dt option flag setting parameter param property prop directive command keyword symbol function method formula package module crate gem".split(" ")
);
const DATA_ATTR_KEY_RE = /^data[-_][a-z0-9]/i;
const DATA_ATTR_HYPHEN_RE = /^data-[a-z0-9]/i;
const NOISY_DATA_ATTR_EXACT: ReadonlySet<string> = new Set(
  "id uid uuid index idx key pos position testid test qa track tracking analytics telemetry event action toggle target dismiss state active selected expanded hidden visible disabled enabled loaded".split(" ")
);
const NOISY_DATA_ATTR_PREFIX_RE =
  /^(?:hidden|excluded|blocked|restricted|disabled|enabled|visible|track|analytics|telemetry|test|qa|is|has|can|show|hide|business)/;
const NON_TITLE_WIDGET_TOKENS: ReadonlySet<string> = new Set(
  "btn button rating star score vote price pricing cost stock cart wishlist favorite bookmark share compare icon svg avatar logo badge tooltip hint toggle checkbox radio input select close count counter".split(" ")
);
const NON_ID_PREFIX_WORDS: ReadonlySet<string> = new Set(
  "jan feb mar apr may jun jul aug sep sept oct nov dec mon tue tues wed thu thur thurs fri sat sun in on at by of to for no".split(" ")
);
const HEADING_TOKEN_RE = /^h([1-6])$/;
const SEMVER_RE =
  /(?<![\w./-])(v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?|v\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)(?![\w./-])/i;
const DATE_DOTTED_RE =
  /^(?:\d{1,2}\.\d{1,2}\.(?:19|20)\d{2}|(?:19|20)\d{2}\.\d{1,2}\.\d{1,2})$/;
const PREFIXED_SPACE_ID_RE =
  /(?:^|[\s(,;|•·])([A-Z]{2,8}\s+\d[\w.-]*|#\d[\w.-]*)(?=$|[\s),;:|•·])/;
const LEADING_DOTTED_ID_RE = /^(\d+(?:\.\d+)+\.?)(?=\s|$|[:)-])/;
const STANDALONE_INT_ID_RE = /^(#?\d{1,8})$/;
const HASH_ID_VALUE_RE = /^#\d[\w.-]*$/;
const TRAILING_FRAGMENT_ACTION_RE = /#(?:comments?|reply|replies|discuss|discussion)$/i;
const TITLE_MAX_CHARS = 200;
const NON_PERSON_NAME_SHORT_STOP: ReadonlySet<string> = new Set(
  "jan january feb february mar march apr april may jun june jul july aug august sep sept september oct october nov november dec december mon monday tue tuesday wed wednesday thu thursday fri friday sat saturday sun sunday read more less view all see show hide open close sign login join get started learn try news story stories article post comment latest breaking updated published posted released created".split(" ")
);
const QUICK_PERSON_NAME_RE = /^[A-Z][a-z]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][a-z'-]+){1,2}$/;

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

export function tokenizeFieldKey(rawKey: string, stripDataPrefix = false): readonly string[] {
  const normalized = normalizeFieldKey(rawKey);
  if (normalized.length === 0) return [];
  const tokens = normalized.split("_").filter((token) => token.length > 0);
  if (
    tokens.length > 1 &&
    tokens[0] === "data" &&
    (stripDataPrefix || DATA_ATTR_HYPHEN_RE.test(rawKey.trim()))
  ) {
    return tokens.slice(1);
  }
  return tokens;
}

function isDataAttributeKey(rawKey: string): boolean {
  return DATA_ATTR_KEY_RE.test(rawKey.trim());
}

function isNoisyDataAttributeKey(rawKey: string): boolean {
  if (!isDataAttributeKey(rawKey)) return false;
  const rest = normalizeFieldKey(rawKey).replace(/^data_/, "");
  if (rest.length === 0) return true;
  const compact = rest.replace(/_/g, "");
  return (
    NOISY_DATA_ATTR_EXACT.has(rest) ||
    NOISY_DATA_ATTR_EXACT.has(compact) ||
    NOISY_DATA_ATTR_PREFIX_RE.test(compact)
  );
}

function classifyTooltipTitleKey(
  keyTokens: readonly string[],
  value: JsonValue
): "none" | "generic" | "widget" {
  if (keyTokens.length < 2 || keyTokens[keyTokens.length - 1] !== "title") return "none";
  const prefix = keyTokens.slice(0, -1);
  if (
    prefix.some(
      (tok) => NON_TITLE_WIDGET_TOKENS.has(tok) || NON_TITLE_WIDGET_TOKENS.has(lemmatizeToken(tok))
    )
  ) {
    return "widget";
  }
  if (typeof value === "string" && isPlainMetricOrDateOrDuration(value.trim())) return "widget";
  return prefix[prefix.length - 1] === "a" ? "generic" : "none";
}

export function isNonActionAddress(value: JsonValue): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return HTTP_ADDRESS_RE.test(trimmed) && !ACTION_ADDRESS_RE.test(trimmed);
}

export function isActionAddress(value: JsonValue): boolean {
  return typeof value === "string" && ACTION_ADDRESS_RE.test(value.trim());
}

export function isAddressLikeValue(value: JsonValue): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return trimmed.length > 0 && (HTTP_ADDRESS_RE.test(trimmed) || ACTION_ADDRESS_RE.test(trimmed) || RELATIVE_ADDRESS_RE.test(trimmed));
}

export function isNonAddressString(value: JsonValue): value is string {
  return typeof value === "string" && value.trim().length > 0 && !isAddressLikeValue(value);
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

function isAgentiveByField(equivKeys: readonly string[]): boolean {
  for (const key of equivKeys) {
    const tokens = tokenizeFieldKey(key);
    if (tokens.length === 2 && tokens[1] === "by" && tokens[0] !== undefined) {
      if (AGENTIVE_BY_PREFIX_TOKENS.has(tokens[0])) return true;
    }
  }
  return false;
}

function isCreatorLikeField(equivKeys: readonly string[]): boolean {
  return (
    matchesFieldTokenSet(equivKeys, CREATOR_FIELD_TOKENS, CREATOR_SUFFIX_TOKENS) ||
    isAgentiveByField(equivKeys)
  );
}

function isCompoundDateWithPrefix(field: string): boolean {
  const tokens = tokenizeFieldKey(field);
  if (tokens.length < 2) return false;
  const last = tokens[tokens.length - 1];
  if (last !== "date" && last !== "at" && last !== "on") return false;
  return tokens.some((tok) => tok.length >= 3 && !GENERIC_DATE_TOKENS.has(tok));
}

function isNonDateOrProseCompoundField(field: string, equivKeys: readonly string[]): boolean {
  return (
    !matchesFieldTokenSet(equivKeys, DATE_FIELD_TOKENS, DATE_FIELD_TOKENS) &&
    !matchesFieldTokenSet(equivKeys, DURATION_FIELD_TOKENS, DURATION_FIELD_TOKENS) &&
    !matchesFieldTokenSet(equivKeys, PROSE_FIELD_TOKENS, PROSE_FIELD_TOKENS) &&
    !matchesFieldTokenSet(equivKeys, VERSION_FIELD_TOKENS, VERSION_FIELD_TOKENS) &&
    !isCompoundDateWithPrefix(field)
  );
}

function hasCompanionAddressMatching(
  key: string,
  indexed: IndexedRecordEntries,
  predicate: (value: JsonValue | undefined) => boolean
): boolean {
  const normBase = normalizeFieldKey(key);
  const strippedBase = normalizeFieldKey(key.replace(TRAILING_PAREN_RE, ""));
  for (const suffix of ADDRESS_SUFFIX_TOKENS) {
    if (predicate(indexed.rawEntries.get(`${key}_${suffix}`))) return true;
    if (normBase.length > 0) {
      const candidates = indexed.normalizedValuesByKey.get(`${normBase}_${suffix}`);
      if (candidates !== undefined && candidates.some(predicate)) return true;
    }
    if (strippedBase.length > 0 && strippedBase !== normBase) {
      const strippedCandidates = indexed.normalizedValuesByKey.get(`${strippedBase}_${suffix}`);
      if (strippedCandidates !== undefined && strippedCandidates.some(predicate)) return true;
    }
  }
  return false;
}

function hasCompanionProfileAddress(key: string, indexed: IndexedRecordEntries): boolean {
  return hasCompanionAddressMatching(key, indexed, isProfileAddress);
}

function isNonProfileItemAddress(value: JsonValue | undefined): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length === 0 || isActionAddress(trimmed) || isProfileAddress(trimmed)) return false;
  if (TRAILING_FRAGMENT_ACTION_RE.test(trimmed)) return false;
  return HTTP_ADDRESS_RE.test(trimmed) || RELATIVE_ADDRESS_RE.test(trimmed);
}

function hasCompanionNonProfileAddress(key: string, indexed: IndexedRecordEntries): boolean {
  return hasCompanionAddressMatching(key, indexed, isNonProfileItemAddress);
}

function isDateLikeText(trimmed: string): boolean {
  const extracted = extractTypedValues(trimmed);
  if (extracted.dates.length > 0 || extracted.dateTimes.length > 0 || extracted.relativeTimes.length > 0) {
    return true;
  }
  return MONTH_NAME_DATE_RE.test(trimmed) || STANDALONE_YEAR_RE.test(trimmed);
}

function isPlainMetricOrDateOrDuration(trimmed: string): boolean {
  if (isNumericLikeString(trimmed) || isDateLikeText(trimmed)) return true;
  const extracted = extractTypedValues(trimmed);
  return (
    extracted.durations[0]?.raw === trimmed ||
    extracted.counts[0]?.raw === trimmed ||
    extracted.metrics[0]?.raw === trimmed ||
    extracted.ratings[0]?.raw === trimmed
  );
}

function isShortTitleFallbackPersonLike(trimmed: string): boolean {
  if (!QUICK_PERSON_NAME_RE.test(trimmed)) return false;
  return trimmed.split(WORD_SPLIT_RE).every((w) => !NON_PERSON_NAME_SHORT_STOP.has(w.toLowerCase().replace(/\.$/, "")));
}

function buildTokenRegexPart(token: string): string {
  const lemma = lemmatizeToken(token);
  const escapedToken = escapeRegExp(token);
  if (lemma === token || lemma.length === 0) return `${escapedToken}s?`;
  return `(?:${escapedToken}|${escapeRegExp(lemma)}s?)`;
}

function buildCompoundLabelExpr(tokens: readonly string[]): string {
  return tokens.map(buildTokenRegexPart).join("[\\s_-]+");
}

function resolveByCreatorProfileFallback(
  indexed: IndexedRecordEntries,
  equivKeys: readonly string[],
  thresholds: FallbackThresholds
): ResolvedRecordField {
  if (!isCreatorLikeField(equivKeys)) return { found: false };
  for (const [key, value] of indexed.presentEntries) {
    if (isDataAttributeKey(key) || !isNonAddressString(value)) continue;
    const trimmed = value.trim();
    if (trimmed.length > thresholds.creatorLabelMaxChars || isNumericLikeString(trimmed)) continue;
    if (hasCompanionProfileAddress(key, indexed)) return { found: true, key, value };
  }
  return { found: false };
}

function resolveByProseColumnFallback(
  indexed: IndexedRecordEntries,
  equivKeys: readonly string[],
  getPrimaryTitle: () => PrimaryTitleMatch | undefined,
  thresholds: FallbackThresholds
): ResolvedRecordField {
  if (!matchesFieldTokenSet(equivKeys, PROSE_FIELD_TOKENS, PROSE_FIELD_TOKENS)) return { found: false };

  const primaryTitle = getPrimaryTitle();
  const candidates: Array<{
    readonly key: string; readonly value: string; readonly normText: string;
    readonly trimmedLength: number; readonly tokenCount: number; readonly allLines: boolean;
  }> = [];

  for (const [key, value] of indexed.presentEntries) {
    if (isDataAttributeKey(key) || !isNonAddressString(value)) continue;
    const trimmed = value.trim();
    if (trimmed.length < thresholds.proseMinChars || isNumericLikeString(trimmed)) continue;
    const wordCount = trimmed.split(WORD_SPLIT_RE).filter((word) => HAS_ALNUM_RE.test(word)).length;
    if (wordCount < thresholds.proseMinWords) continue;
    const normText = normalizeComparisonText(trimmed);
    if (primaryTitle !== undefined && (key === primaryTitle.key || normText === primaryTitle.normText)) continue;
    candidates.push({
      key, value, normText, trimmedLength: trimmed.length,
      tokenCount: tokenizeFieldKey(key).length, allLines: isAllLinesKey(normalizeFieldKey(key))
    });
  }
  if (candidates.length === 0) return { found: false };

  const hasBase = candidates.some((candidate) => !candidate.allLines);
  const preferKey = (a: (typeof candidates)[number], b: (typeof candidates)[number]): boolean =>
    (b.allLines && !a.allLines) ||
    (b.allLines === a.allLines && (a.tokenCount < b.tokenCount || (a.tokenCount === b.tokenCount && a.key.length < b.key.length)));

  const bestByText = new Map<string, (typeof candidates)[number]>();
  for (const candidate of candidates) {
    if (hasBase && candidate.allLines && primaryTitle !== undefined && candidate.normText.includes(primaryTitle.normText)) continue;
    const existing = bestByText.get(candidate.normText);
    if (existing === undefined || preferKey(candidate, existing)) bestByText.set(candidate.normText, candidate);
  }

  let best: (typeof candidates)[number] | undefined;
  for (const candidate of bestByText.values()) {
    if (best === undefined || candidate.trimmedLength > best.trimmedLength || (candidate.trimmedLength === best.trimmedLength && preferKey(candidate, best))) {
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
    if (isDataAttributeKey(key) || !isNonAddressString(value)) continue;
    const trimmed = value.trim();
    const extracted = extractTypedValues(trimmed);
    let baseScore = 0;
    if (extracted.dates.length > 0 || extracted.dateTimes.length > 0) baseScore = 110;
    else if (MONTH_NAME_DATE_RE.test(trimmed)) baseScore = 95;
    else if (allowYearFallback && STANDALONE_YEAR_RE.test(trimmed)) baseScore = 60;
    else if (allowYearFallback && EMBEDDED_YEAR_RE.test(trimmed)) baseScore = 30;
    if (baseScore === 0) continue;

    const normKey = normalizeFieldKey(key);
    const prefixHits = countDatePrefixHits(trimmed, prefixTokens, thresholds.datePrefixStemMinLength);
    let score = baseScore + prefixHits * 200 + (isAllLinesKey(normKey) ? 0 : 20);
    if (primaryTitle !== undefined && (key === primaryTitle.key || normalizeComparisonText(trimmed) === primaryTitle.normText)) {
      score -= 50;
    }
    if (score <= 0) continue;
    if (best === undefined || score > best.score || (score === best.score && trimmed.length < best.length)) {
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
  if (!matchesFieldTokenSet(equivKeys, DURATION_FIELD_TOKENS, DURATION_FIELD_TOKENS)) return { found: false };

  const primaryTitle = getPrimaryTitle();
  let fallbackMatch: { readonly key: string; readonly value: string } | undefined;

  for (const [key, value] of indexed.presentEntries) {
    if (isDataAttributeKey(key) || !isNonAddressString(value)) continue;
    const firstDuration = extractTypedValues(value.trim()).durations[0];
    if (firstDuration === undefined) continue;

    const normKey = normalizeFieldKey(key);
    const isTitleEntry =
      primaryTitle !== undefined && (key === primaryTitle.key || normalizeComparisonText(value) === primaryTitle.normText);
    if (!isAllLinesKey(normKey) && !isTitleEntry) return { found: true, key, value: firstDuration.raw };
    if (fallbackMatch === undefined) fallbackMatch = { key, value: firstDuration.raw };
  }

  return fallbackMatch !== undefined ? { found: true, key: fallbackMatch.key, value: fallbackMatch.value } : { found: false };
}

function resolveByVersionFallback(
  indexed: IndexedRecordEntries,
  equivKeys: readonly string[],
  getPrimaryTitle: () => PrimaryTitleMatch | undefined
): ResolvedRecordField {
  if (!matchesFieldTokenSet(equivKeys, VERSION_FIELD_TOKENS, VERSION_FIELD_TOKENS)) return { found: false };
  const primaryTitle = getPrimaryTitle();
  let best: { readonly key: string; readonly value: string; readonly score: number } | undefined;
  for (const [key, value] of indexed.presentEntries) {
    if (isDataAttributeKey(key) || !isNonAddressString(value)) continue;
    const trimmed = value.trim();
    const match = SEMVER_RE.exec(trimmed);
    if (match === null || match[1] === undefined) continue;
    const candidate = match[1];
    if (!candidate.toLowerCase().startsWith("v") && DATE_DOTTED_RE.test(candidate)) continue;
    let score = 100 + (trimmed === candidate ? 50 : 0) + (isAllLinesKey(normalizeFieldKey(key)) ? 0 : 20);
    if (primaryTitle !== undefined && (key === primaryTitle.key || normalizeComparisonText(trimmed) === primaryTitle.normText)) {
      score -= 15;
    }
    if (best === undefined || score > best.score) best = { key, value: candidate, score };
  }
  return best !== undefined ? { found: true, key: best.key, value: best.value } : { found: false };
}

function extractPrefixedOrDottedId(trimmed: string, allowBareInt: boolean): { value: string; rank: number } | undefined {
  if (STRUCTURED_ID_RE.test(trimmed)) return { value: trimmed, rank: 4 };
  const prefixed = PREFIXED_SPACE_ID_RE.exec(trimmed);
  if (prefixed !== null && prefixed[1] !== undefined) {
    const candidate = prefixed[1];
    const firstWord = candidate.split(/\s+/)[0]?.toLowerCase() ?? "";
    if (!firstWord.startsWith("#") && NON_ID_PREFIX_WORDS.has(firstWord)) {
      // Skip month/day/preposition + digit (e.g. "Oct 6", "May 2026").
    } else {
      return { value: candidate, rank: 3 };
    }
  }
  const dotted = LEADING_DOTTED_ID_RE.exec(trimmed);
  if (dotted !== null && dotted[1] !== undefined) {
    const stripped = dotted[1].replace(/\.$/, "");
    if (!DATE_DOTTED_RE.test(stripped)) {
      return { value: dotted[1], rank: 2 };
    }
  }
  if (allowBareInt && STANDALONE_INT_ID_RE.test(trimmed)) {
    if (trimmed.startsWith("#") || !STANDALONE_YEAR_RE.test(trimmed)) {
      return { value: trimmed, rank: 1 };
    }
  }
  return undefined;
}

function resolveByStructuredIdentifierFallback(
  indexed: IndexedRecordEntries,
  equivKeys: readonly string[]
): ResolvedRecordField {
  const idSuffixes = new Set([...IDENTIFIER_FIELD_TOKENS, ...NUMBER_ID_SUFFIX_TOKENS]);
  if (!matchesFieldTokenSet(equivKeys, IDENTIFIER_FIELD_TOKENS, idSuffixes)) return { found: false };
  const allowBareInt = equivKeys.some((key) => {
    const last = tokenizeFieldKey(key).at(-1);
    return last !== undefined && (NUMBER_ID_SUFFIX_TOKENS.has(last) || last === "id");
  });
  let best: { readonly key: string; readonly value: string; readonly score: number } | undefined;
  for (const [key, value] of indexed.presentEntries) {
    // Allow numeric `#42`-style issue/record identifiers even though `#` also prefixes anchor links.
    if (isDataAttributeKey(key) || typeof value !== "string") continue;
    const trimmed = value.trim();
    if (!isNonAddressString(value) && !HASH_ID_VALUE_RE.test(trimmed)) continue;
    const extracted = extractPrefixedOrDottedId(trimmed, allowBareInt);
    if (extracted === undefined) continue;
    const score = extracted.rank * 10 + (isAllLinesKey(normalizeFieldKey(key)) ? 0 : 5);
    if (best === undefined || score > best.score) best = { key, value: extracted.value, score };
  }
  return best !== undefined ? { found: true, key: best.key, value: best.value } : { found: false };
}

/** Resolves a likely primary title/headline cell when opaque keys lack explicit labels. */
export function resolveByTitleFallback(indexed: IndexedRecordEntries): ResolvedRecordField {
  let best: { readonly key: string; readonly value: string; readonly score: number } | undefined;
  for (const [key, value] of indexed.presentEntries) {
    if (isDataAttributeKey(key) || !isNonAddressString(value) || isAllLinesKey(normalizeFieldKey(key))) continue;
    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed.length > TITLE_MAX_CHARS) continue;
    if (hasCompanionProfileAddress(key, indexed) || isPlainMetricOrDateOrDuration(trimmed)) continue;
    const tokens = tokenizeFieldKey(key);
    const tooltipKind = classifyTooltipTitleKey(tokens, value);
    if (tooltipKind === "widget") continue;
    const hasLinkedItemUrl = hasCompanionNonProfileAddress(key, indexed);
    let keyScore = 0;
    for (const token of tokens) {
      const headingMatch = HEADING_TOKEN_RE.exec(token);
      if (headingMatch !== null) keyScore = Math.max(keyScore, 70 - Number(headingMatch[1]) * 3);
      else if (token === "heading" || token === "title" || token === "term" || token === "dt") keyScore = Math.max(keyScore, 55);
      else if (token === "a" || token === "link") keyScore = Math.max(keyScore, 40);
    }
    if (tooltipKind === "generic") keyScore = Math.max(0, keyScore - 35);
    if (!hasLinkedItemUrl && keyScore === 0) continue;
    const score =
      (hasLinkedItemUrl ? 100 : 0) +
      keyScore +
      (!isShortTitleFallbackPersonLike(trimmed) ? 10 : 0) +
      (trimmed.length >= 4 ? 5 : 0);
    if (best === undefined || score > best.score) best = { key, value, score };
  }
  return best !== undefined ? { found: true, key: best.key, value: best.value } : { found: false };
}

function resolveClaimedProseKey(
  indexed: IndexedRecordEntries,
  getPrimaryTitle: () => PrimaryTitleMatch | undefined,
  thresholds: FallbackThresholds
): string | undefined {
  const prose = resolveByProseColumnFallback(indexed, ["description"], getPrimaryTitle, thresholds);
  return prose.found ? prose.key : undefined;
}

function matchValueLabelInText(
  text: string,
  targetSingleLemmas: ReadonlySet<string>,
  multiTokenTargets: readonly (readonly string[])[],
  allowLabelBeforeNumber: boolean
): string | undefined {
  const trimmed = text.trim();
  if (trimmed.length === 0 || isAddressLikeValue(trimmed)) return undefined;
  for (const tokens of multiTokenTargets) {
    const labelExpr = buildCompoundLabelExpr(tokens);
    const numBefore = new RegExp(`(?<![\\w.-])${FORMATTED_NUM_SOURCE}\\s+${labelExpr}\\b`, "i").exec(trimmed);
    if (numBefore !== null) return numBefore[0];
    if (allowLabelBeforeNumber) {
      const labelFirst = new RegExp(`\\b${labelExpr}\\s*[:=#-]?\\s*${FORMATTED_NUM_SOURCE}(?![\\w.])`, "i").exec(trimmed);
      if (labelFirst !== null) return labelFirst[0];
    }
  }
  const extracted = extractTypedValues(trimmed);
  for (const metric of extracted.metrics) if (targetSingleLemmas.has(metric.unit)) return metric.raw;
  for (const count of extracted.counts) if (targetSingleLemmas.has(count.unit)) return count.raw;
  if (targetSingleLemmas.has("star") || targetSingleLemmas.has("rating")) {
    if (extracted.ratings[0] !== undefined) return extracted.ratings[0].raw;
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
      multiTokenTargets.push(tokens);
    }
  }
  if (targetSingleLemmas.size === 0 && multiTokenTargets.length === 0) return { found: false };
  for (const [key, value] of presentEntries) {
    if (isDataAttributeKey(key) || typeof value !== "string" || isAddressLikeValue(value)) continue;
    const matched = matchValueLabelInText(value, targetSingleLemmas, multiTokenTargets, true);
    if (matched !== undefined) return { found: true, key, value: matched };
  }
  return { found: false };
}

function isCountFallbackField(equivKeys: readonly string[]): boolean {
  if (matchesFieldTokenSet(equivKeys, COUNT_FALLBACK_FIELD_TOKENS, COUNT_FALLBACK_FIELD_TOKENS)) {
    return true;
  }
  return equivKeys.some((key) => {
    const tokens = tokenizeFieldKey(key);
    return tokens.length >= 2 && tokens[tokens.length - 1] === "count" && COUNT_FALLBACK_FIELD_TOKENS.has(tokens[tokens.length - 2] ?? "");
  });
}

function resolveByAbbreviatedCountFallback(
  indexed: IndexedRecordEntries,
  equivKeys: readonly string[],
  getPrimaryTitle: () => PrimaryTitleMatch | undefined,
  excludeKeys?: ReadonlySet<string>
): ResolvedRecordField {
  if (!isCountFallbackField(equivKeys)) return { found: false };
  const requestedTokens = new Set<string>(equivKeys.flatMap((eq) => tokenizeFieldKey(eq).flatMap((t) => [t, lemmatizeToken(t)])));
  const primaryTitle = getPrimaryTitle();
  let best: { readonly key: string; readonly value: JsonValue; readonly rank: number } | undefined;
  for (const [key, value] of indexed.presentEntries) {
    if (excludeKeys?.has(key)) continue;
    if (isDataAttributeKey(key) || isAllLinesKey(normalizeFieldKey(key))) continue;
    if (typeof value === "string") {
      if (!isNonAddressString(value)) continue;
    } else if (typeof value !== "number") {
      continue;
    }
    if (primaryTitle !== undefined && key === primaryTitle.key) continue;
    const keyTokens = tokenizeFieldKey(key);
    if (keyTokens.some((tok) => NON_COUNT_KEY_TOKENS.has(tok))) continue;
    if (keyTokens.some((tok) => COUNT_FALLBACK_FIELD_TOKENS.has(tok) && !requestedTokens.has(tok) && !requestedTokens.has(lemmatizeToken(tok)))) continue;
    if (typeof value === "string" && primaryTitle !== undefined && normalizeComparisonText(value) === primaryTitle.normText) continue;
    const rank = scoreStandaloneCountValue(value);
    if (rank > 0 && (best === undefined || rank > best.rank)) {
      best = { key, value: typeof value === "string" ? value.trim() : value, rank };
    }
  }
  return best !== undefined ? { found: true, key: best.key, value: best.value } : { found: false };
}

/**
 * Runs Tier-4 domain-neutral value/companion fallbacks in deterministic priority order:
 * creator profile, prose summary, date/year, duration, version, structured/prefixed/dotted
 * identifier, opaque title, availability status, metric value-label, and standalone numeric count.
 */
export function resolveTier4FieldFallback(
  indexed: IndexedRecordEntries,
  field: string,
  equivKeys: readonly string[],
  getPrimaryTitle: () => PrimaryTitleMatch | undefined,
  thresholds: FallbackThresholds,
  options?: {
    readonly excludeKeys?: ReadonlySet<string> | undefined;
    readonly skipUnlabeledCountFallback?: boolean | undefined;
  }
): ResolvedRecordField {
  const creatorMatch = resolveByCreatorProfileFallback(indexed, equivKeys, thresholds);
  if (creatorMatch.found) return creatorMatch;
  const proseMatch = resolveByProseColumnFallback(indexed, equivKeys, getPrimaryTitle, thresholds);
  if (proseMatch.found) return proseMatch;
  const dateMatch = resolveByDateValueFallback(indexed, field, equivKeys, getPrimaryTitle, thresholds);
  if (dateMatch.found) return dateMatch;
  const durationMatch = resolveByDurationValueFallback(indexed, equivKeys, getPrimaryTitle);
  if (durationMatch.found) return durationMatch;
  const versionMatch = resolveByVersionFallback(indexed, equivKeys, getPrimaryTitle);
  if (versionMatch.found) return versionMatch;
  const identifierMatch = resolveByStructuredIdentifierFallback(indexed, equivKeys);
  if (identifierMatch.found) return identifierMatch;
  if (matchesFieldTokenSet(equivKeys, TITLE_FALLBACK_FIELD_TOKENS, TITLE_FALLBACK_FIELD_TOKENS)) {
    const titleMatch = resolveByTitleFallback(indexed);
    if (titleMatch.found) return titleMatch;
  }
  const availabilityMatch = resolveByAvailabilityValueFallback({
    indexed,
    equivKeys,
    primaryTitle: getPrimaryTitle(),
    claimedProseKey: resolveClaimedProseKey(indexed, getPrimaryTitle, thresholds),
    excludeKeys: options?.excludeKeys,
    tokenize: tokenizeFieldKey,
    isDataAttr: isDataAttributeKey,
    isNonAddrString: isNonAddressString,
    isAllLines: isAllLinesKey,
    normalizeText: normalizeComparisonText
  });
  if (availabilityMatch.found) return availabilityMatch;
  const valueLabelMatch = resolveByValueLabelFallback(indexed.presentEntries, equivKeys);
  if (valueLabelMatch.found) return valueLabelMatch;
  if (options?.skipUnlabeledCountFallback === true) return { found: false };
  return resolveByAbbreviatedCountFallback(indexed, equivKeys, getPrimaryTitle, options?.excludeKeys);
}

/** Shared compound/heuristic helper bundle consumed by `extraction-field-match.ts`. */
export const FALLBACK_MATCH_HELPERS = {
  FORMATTED_NUM_SOURCE,
  AGENTIVE_BY_PREFIX_TOKENS,
  IDENTIFIER_FIELD_TOKENS,
  NUMBER_ID_SUFFIX_TOKENS,
  isCreatorLikeField,
  isCompoundDateWithPrefix,
  isNonDateOrProseCompoundField,
  isDateLikeText,
  isDataAttributeKey,
  isNoisyDataAttributeKey,
  classifyTooltipTitleKey,
  buildCompoundLabelExpr,
  resolveClaimedProseKey,
  matchValueLabelInText,
  resolveByDateValueFallback
} as const;
