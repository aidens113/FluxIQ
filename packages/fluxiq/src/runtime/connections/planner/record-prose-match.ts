import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { extractCurrencies, extractDates, extractRatings, extractRelativeTimes } from "../grounding/index.ts";
import { normalizeFieldKey } from "./constraints.ts";
import type { ResolvedRecordField } from "./field-match-fallbacks.ts";

const ADDRESS_RE = /^(?:https?:\/\/|\/|javascript:|mailto:|#)/i;
const DATA_ATTR_KEY_RE = /^data[-_][a-z0-9]/i;
const MULTI_SENTENCE_RE = /[.!?]\s+\S/;
const WHITESPACE_RUN_RE = /\s+/g;
const LINE_SPLIT_RE = /\r?\n/;
const SEGMENT_SPLIT_RE = /\s+[·|•—–]\s+|\s+-\s+/;
const STRONG_SEGMENT_SPLIT_RE = /\s+[·|•—–]\s+/;
const TRADEMARK_SUFFIX_RE = /[®™]+$/;
const EDGE_PUNCT_RE = /^[\s,;:|·•—–-]+|[\s,;:|·•—–-]+$/g;

const MAX_TITLE_FOR_EMBEDDED_CHARS = 160;
const MAX_ENTITY_CHARS = 80;
const MAX_ENTITY_WORDS = 8;
const MAX_LOCATION_CHARS = 80;
const MIN_BRAND_WORD_COUNT = 2;
const MIN_BRAND_CHARS = 2;
const MIN_DELIMITED_SEGMENTS = 2;
const MIN_K_SALARY_FLOOR = 10;

const PRIMARY_TITLE_KEYS: ReadonlySet<string> = new Set([
  "title", "name", "heading", "label", "subject"
]);
const BRAND_KEYS: ReadonlySet<string> = new Set(["brand"]);
const MODEL_KEYS: ReadonlySet<string> = new Set(["model", "model_name", "product_model"]);
const LOCATION_KEYS: ReadonlySet<string> = new Set([
  "location", "city", "job_location", "office_location", "work_location"
]);
const LOCATION_EXCLUDED_KEYS: ReadonlySet<string> = new Set([
  "location_type", "workplace_type", "work_mode", "work_type"
]);
const COMPANY_KEYS: ReadonlySet<string> = new Set([
  "company", "employer", "organization", "organisation", "institution",
  "agency", "district", "school_district", "school", "hospital", "university", "college", "academy"
]);
const DATE_KEYS: ReadonlySet<string> = new Set([
  "date", "posted", "posted_date", "date_posted", "post_date",
  "published", "published_date", "published_at", "date_published",
  "created", "created_date", "created_at", "date_created",
  "updated", "updated_date", "updated_at", "date_updated",
  "listing_date", "job_date"
]);
const STANDALONE_TODAY_RE = /^(?:(?:posted|published|updated|created)\s*(?:[:=-]\s*|\s+on\s+|\s+))?(today)$/i;
const SALARY_KEYS: ReadonlySet<string> = new Set([
  "salary", "compensation", "pay", "wage", "wages", "stipend",
  "hourly_rate", "pay_range", "salary_range", "annual_salary"
]);
const RATING_KEYS: ReadonlySet<string> = new Set([
  "rating", "ratings", "star_rating", "stars"
]);
const NON_ENTITY_KEY_TOKENS: ReadonlySet<string> = new Set(
  "price cost salary pay wage compensation rating ratings stars review reviews date time timestamp updated created published posted url href link src uri permalink location city address status availability stock inventory id identifier sku upc ean isbn asin count downloads views likes votes comments replies forks stars".split(" ")
);

const NON_BRAND_LEADING_WORDS: ReadonlySet<string> = new Set(
  "the a an new used pre-owned preowned refurbished open-box open men's mens women's womens kids kid's youth unisex custom vintage classic pack set pair lot qty for with original genuine replacement".split(" ")
);

const NON_COMPANY_EXACT_PHRASES: ReadonlySet<string> = new Set([
  "full-time", "full time", "part-time", "part time", "contract", "contractor",
  "temporary", "temp", "permanent", "internship", "intern", "freelance", "seasonal",
  "per diem", "volunteer", "apply", "apply now", "easy apply", "quick apply",
  "save", "saved", "new", "featured", "sponsored", "promoted", "urgent",
  "urgently hiring", "actively hiring", "now hiring", "hiring", "view job",
  "view details", "learn more", "read more", "add to cart", "buy now",
  "in stock", "out of stock", "sold out", "available", "unavailable",
  "remote", "hybrid", "on-site", "onsite", "in-office", "in office"
]);

const ENTITY_CUE_WORDS: ReadonlySet<string> = new Set(
  "school schools district academy university college institute hospital health clinic medical center inc llc ltd corp corporation co company group labs lab technologies technology tech systems solutions partners studio studios foundation association county city town department dept bank financial media network networks services agency org organization".split(" ")
);

const TWO_LETTER_REGION_CODES: ReadonlySet<string> = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID", "IL", "IN", "IA",
  "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ",
  "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT",
  "VA", "WA", "WV", "WI", "WY", "DC", "PR", "GU", "VI", "AS", "MP",
  "AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT", "UK"
]);

const FULL_REGION_NAMES: ReadonlySet<string> = new Set([
  "alabama", "alaska", "arizona", "arkansas", "california", "colorado", "connecticut",
  "delaware", "florida", "georgia", "hawaii", "idaho", "illinois", "indiana", "iowa",
  "kansas", "kentucky", "louisiana", "maine", "maryland", "massachusetts", "michigan",
  "minnesota", "mississippi", "missouri", "montana", "nebraska", "nevada", "new hampshire",
  "new jersey", "new mexico", "new york", "north carolina", "north dakota", "ohio",
  "oklahoma", "oregon", "pennsylvania", "rhode island", "south carolina", "south dakota",
  "tennessee", "texas", "utah", "vermont", "virginia", "washington", "west virginia",
  "wisconsin", "wyoming", "district of columbia", "puerto rico",
  "canada", "united states", "usa", "united kingdom", "australia", "germany", "france",
  "ontario", "quebec", "british columbia", "alberta", "manitoba", "saskatchewan"
]);

const CITY_REGION_RE =
  /^([A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*){0,3}),\s*([A-Za-z][A-Za-z .]{1,22})(?:\s+\d{5}(?:-\d{4})?)?(?:\s*\([^)]{1,24}\))?$/;
const WORK_MODE_SEGMENT_RE =
  /^(?:remote|hybrid|in[- ]office|on[- ]site)(?:\s*(?:,|\(|\/)\s*[A-Za-z0-9 .,'-]{1,28}\)?)?$/i;
const STRONG_AVAIL_PHRASE_RE =
  /\b(?:in[\s_-]+stock|out[\s_-]+of[\s_-]+stock|sold[\s_-]+out|apply\s+now|easy\s+apply|posted\s+\d+|days?\s+ago|hours?\s+ago|weeks?\s+ago|months?\s+ago)\b/i;
const HAS_UPPER_RE = /\p{Lu}/u;
const HAS_LETTER_RE = /\p{L}/u;
const STARTS_WITH_LETTER_RE = /^\p{L}/u;
const PURE_NUMBER_OR_PRICE_RE =
  /^[~≈$€£¥+-]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s*[kKmMbBtT%])?\+?$/;
const YEAR_OR_RANGE_PREFIX_RE = /^\d{4}(?:[-–]\d{2,4})?$/;
const DATE_KEY_TOKEN_RE = /(?:^|_)(?:date|time|timestamp|updated|created|published|posted)(?:_|$)/;

const SALARY_CURRENCY_RANGE_RE =
  /(?:(?:USD|CAD|AUD|GBP|EUR)\s+)?[$€£¥]\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?(?:\s*[kKmM])?(?:\s*(?:\/|\s+per\s+|\s+a\s+)(?:hr|hour|yr|year|mo|month|wk|week|day))?\s*(?:[-–—]|to)\s*(?:(?:USD|CAD|AUD|GBP|EUR)\s+)?[$€£¥]?\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?(?:\s*[kKmM])?(?:\s*(?:\/|\s+per\s+|\s+a\s+)(?:hr|hour|yr|year|mo|month|wk|week|day)|\s+(?:annually|hourly|a\s+year|per\s+year))?/i;
const SALARY_K_RANGE_RE =
  /\b(\d{2,3}(?:\.\d+)?)\s*[kK]\s*(?:[-–—]|to)\s*(\d{2,4}(?:\.\d+)?)\s*[kK](?:\s*(?:\/|\s+per\s+|\s+a\s+)(?:yr|year)|\s+annually)?\b/;
const SALARY_SINGLE_PERIOD_RE =
  /(?:(?:USD|CAD|AUD|GBP|EUR)\s+)?[$€£¥]\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?(?:\s*[kKmM])?\s*(?:(?:\/|\s+per\s+|\s+a\s+)(?:hr|hour|yr|year|mo|month|wk|week|day)\b|\s+(?:annually|hourly)\b)/i;
const SALARY_ISO_PREFIX_RE =
  /\b(?:USD|CAD|AUD|GBP|EUR)\s+[$€£¥]\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?(?:\s*[kKmM])?(?:\s*(?:[-–—]|to)\s*(?:(?:USD|CAD|AUD|GBP|EUR)\s+)?[$€£¥]?\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?(?:\s*[kKmM])?)?(?:\s*(?:\/|\s+per\s+|\s+a\s+)(?:hr|hour|yr|year|mo|month|wk|week|day)|\s+(?:annually|hourly))?/i;
const SALARY_LABELED_RE =
  /\b(?:salary|compensation|pay|wage)\s*[:=-]\s*((?:(?:USD|CAD|AUD|GBP|EUR)\s+)?[$€£¥]\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?(?:\s*[kKmM])?(?:\s*(?:[-–—]|to)\s*[$€£¥]?\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?(?:\s*[kKmM])?)?)/i;

const isAllLinesKey = (normKey: string): boolean => normKey === "all_lines" || normKey.endsWith("_all_lines");
const isParagraphKey = (normKey: string): boolean => /^p_\d+$/.test(normKey) || normKey.includes("_p_") || normKey === "subtitle" || normKey === "sub_title" || normKey === "meta";
const isAddressOrEmpty = (value: JsonValue | undefined): boolean =>
  typeof value !== "string" || value.trim().length === 0 || ADDRESS_RE.test(value.trim());

function normalizeText(value: string): string {
  return value.trim().replace(WHITESPACE_RUN_RE, " ").toLowerCase();
}

function matchesFieldKeys(
  equivKeys: readonly string[],
  keys: ReadonlySet<string>,
  excluded?: ReadonlySet<string>
): boolean {
  for (const rawKey of equivKeys) {
    const norm = normalizeFieldKey(rawKey);
    if (norm.length === 0 || excluded?.has(norm)) continue;
    const parts = norm.split("_");
    const last = parts[parts.length - 1] ?? "";
    const lastTwo = parts.length >= 2 ? `${parts[parts.length - 2]}_${last}` : "";
    if (excluded !== undefined && (excluded.has(last) || (lastTwo.length > 0 && excluded.has(lastTwo)))) continue;
    if (keys.has(norm) || keys.has(last) || (lastTwo.length > 0 && keys.has(lastTwo))) return true;
  }
  return false;
}

function splitSegments(text: string): readonly string[] {
  const out: string[] = [];
  for (const line of text.split(LINE_SPLIT_RE)) {
    const trimmedLine = line.trim();
    if (trimmedLine.length === 0) continue;
    for (const part of trimmedLine.split(SEGMENT_SPLIT_RE)) {
      const cleaned = part.replace(EDGE_PUNCT_RE, "").trim();
      if (cleaned.length > 0) out.push(cleaned);
    }
  }
  return out;
}

function isLocationSegment(segment: string): boolean {
  const trimmed = segment.trim();
  if (trimmed.length < 2 || trimmed.length > MAX_LOCATION_CHARS || MULTI_SENTENCE_RE.test(trimmed)) return false;
  if (ADDRESS_RE.test(trimmed) || trimmed.includes("$") || trimmed.includes("€") || trimmed.includes("£")) return false;
  if (WORK_MODE_SEGMENT_RE.test(trimmed)) return true;
  const match = CITY_REGION_RE.exec(trimmed);
  if (match === null || match[2] === undefined) return false;
  const regionRaw = match[2].trim();
  if (TWO_LETTER_REGION_CODES.has(regionRaw)) return true;
  return FULL_REGION_NAMES.has(regionRaw.toLowerCase());
}

function extractSalaryFromText(text: string): string | undefined {
  const trimmed = text.trim();
  if (trimmed.length === 0 || ADDRESS_RE.test(trimmed)) return undefined;
  const currencyRange = SALARY_CURRENCY_RANGE_RE.exec(trimmed);
  if (currencyRange !== null) return currencyRange[0].trim();
  const isoMatch = SALARY_ISO_PREFIX_RE.exec(trimmed);
  if (isoMatch !== null) return isoMatch[0].trim();
  const singlePeriod = SALARY_SINGLE_PERIOD_RE.exec(trimmed);
  if (singlePeriod !== null) return singlePeriod[0].trim();
  const labeled = SALARY_LABELED_RE.exec(trimmed);
  if (labeled?.[1] !== undefined) return labeled[1].trim();
  const kRange = SALARY_K_RANGE_RE.exec(trimmed);
  if (kRange !== null && kRange[1] !== undefined && kRange[2] !== undefined) {
    const low = Number(kRange[1]);
    const high = Number(kRange[2]);
    if (Number.isFinite(low) && Number.isFinite(high) && low >= MIN_K_SALARY_FLOOR && high >= low) {
      return kRange[0].trim();
    }
  }
  return undefined;
}

function splitDelimitedTitleSegments(rawTitle: string): readonly string[] {
  return rawTitle
    .split(STRONG_SEGMENT_SPLIT_RE)
    .map((part) => part.replace(EDGE_PUNCT_RE, "").trim())
    .filter((part) => part.length > 0);
}

function isLikelyCompanySegment(segment: string, titleNorm: string | undefined): boolean {
  const cleaned = segment.replace(EDGE_PUNCT_RE, "").trim();
  if (cleaned.length < 2 || cleaned.length > MAX_ENTITY_CHARS) return false;
  if (MULTI_SENTENCE_RE.test(cleaned) || ADDRESS_RE.test(cleaned) || !HAS_LETTER_RE.test(cleaned)) return false;
  const words = cleaned.split(WHITESPACE_RUN_RE);
  if (words.length > MAX_ENTITY_WORDS) return false;
  const norm = normalizeText(cleaned);
  if (titleNorm !== undefined && norm === titleNorm) return false;
  if (NON_COMPANY_EXACT_PHRASES.has(norm) || PURE_NUMBER_OR_PRICE_RE.test(cleaned)) return false;
  if (isLocationSegment(cleaned) || extractSalaryFromText(cleaned) !== undefined) return false;
  if (STRONG_AVAIL_PHRASE_RE.test(cleaned)) return false;
  if (extractCurrencies(cleaned).length > 0 || extractRatings(cleaned).length > 0) return false;
  if (extractDates(cleaned).length > 0 || extractRelativeTimes(cleaned).length > 0) return false;
  const hasCue = words.some((word) => ENTITY_CUE_WORDS.has(word.toLowerCase().replace(/[.,]+$/, "")));
  return hasCue || HAS_UPPER_RE.test(cleaned);
}

function collectOrderedEntries(
  record: JsonObject,
  titleKey: string | undefined
): readonly { readonly key: string; readonly normKey: string; readonly value: string; readonly priority: number }[] {
  const entries: Array<{ readonly key: string; readonly normKey: string; readonly value: string; readonly priority: number }> = [];
  for (const [key, value] of Object.entries(record)) {
    if (DATA_ATTR_KEY_RE.test(key.trim()) || isAddressOrEmpty(value)) continue;
    const str = (value as string).trim();
    const normKey = normalizeFieldKey(key);
    const priority =
      isParagraphKey(normKey) ? 1 :
      isAllLinesKey(normKey) ? 3 :
      key === titleKey ? 4 :
      2;
    entries.push({ key, normKey, value: str, priority });
  }
  return entries.sort((left, right) => left.priority - right.priority);
}

function extractDelimitedTitleHead(rawTitle: string): { readonly head: string; readonly tail: readonly string[] } | undefined {
  const segments = splitDelimitedTitleSegments(rawTitle);
  if (segments.length >= MIN_DELIMITED_SEGMENTS) {
    const head = segments[0]!;
    const tail = segments.slice(1);
    const hasLocationTail = tail.some((seg) => isLocationSegment(seg));
    const headNorm = normalizeText(head);
    const hasCompanyTail = segments.length >= 3 && tail.some((seg) => isLikelyCompanySegment(seg, headNorm));
    if (hasLocationTail || hasCompanyTail) return { head, tail };
  }
  const lines = rawTitle.split(LINE_SPLIT_RE).map((line) => line.trim()).filter((line) => line.length > 0);
  if (lines.length >= MIN_DELIMITED_SEGMENTS) {
    const head = lines[0]!;
    const tail = lines.slice(1);
    const hasLocationTail = tail.some((seg) => isLocationSegment(seg));
    const headNorm = normalizeText(head);
    const hasCompanyTail = lines.length >= 3 && tail.some((seg) => isLikelyCompanySegment(seg, headNorm));
    if (hasLocationTail || hasCompanyTail) return { head, tail };
  }
  return undefined;
}

function extractBrandFromTitle(rawTitle: string): string | undefined {
  const delimited = extractDelimitedTitleHead(rawTitle);
  const baseTitle = (delimited?.head ?? rawTitle).trim();
  if (baseTitle.length === 0 || baseTitle.length > MAX_TITLE_FOR_EMBEDDED_CHARS || ADDRESS_RE.test(baseTitle)) {
    return undefined;
  }
  if (MULTI_SENTENCE_RE.test(baseTitle)) return undefined;
  const tokens = baseTitle.split(WHITESPACE_RUN_RE).filter((token) => token.length > 0);
  if (tokens.length < MIN_BRAND_WORD_COUNT) return undefined;
  const rawFirst = tokens[0]!.replace(TRADEMARK_SUFFIX_RE, "").replace(EDGE_PUNCT_RE, "");
  if (rawFirst.length < MIN_BRAND_CHARS || !STARTS_WITH_LETTER_RE.test(rawFirst)) return undefined;
  if (YEAR_OR_RANGE_PREFIX_RE.test(rawFirst)) return undefined;
  if (NON_BRAND_LEADING_WORDS.has(rawFirst.toLowerCase())) return undefined;
  return rawFirst;
}

function resolveEmbeddedLocation(record: JsonObject, titleKey: string | undefined): ResolvedRecordField {
  const entries = collectOrderedEntries(record, titleKey);
  for (const entry of entries) {
    if (isLocationSegment(entry.value)) return { found: true, key: entry.key, value: entry.value };
    for (const seg of splitSegments(entry.value)) {
      if (isLocationSegment(seg)) return { found: true, key: entry.key, value: seg };
    }
  }
  return { found: false };
}

function resolveEmbeddedCompany(
  record: JsonObject,
  rawTitle: string | undefined,
  titleKey: string | undefined
): ResolvedRecordField {
  const delimited = rawTitle !== undefined ? extractDelimitedTitleHead(rawTitle) : undefined;
  const titleHeadNorm = delimited !== undefined ? normalizeText(delimited.head) : rawTitle !== undefined ? normalizeText(rawTitle) : undefined;

  if (delimited !== undefined && titleKey !== undefined) {
    for (const seg of delimited.tail) {
      if (isLikelyCompanySegment(seg, titleHeadNorm)) return { found: true, key: titleKey, value: seg };
    }
  }

  let best: { readonly key: string; readonly value: string; readonly rank: number } | undefined;
  for (const entry of collectOrderedEntries(record, titleKey)) {
    const keyTokens = entry.normKey.split("_");
    if (keyTokens.some((tok) => NON_ENTITY_KEY_TOKENS.has(tok))) continue;
    const isAllLines = isAllLinesKey(entry.normKey);
    const segments = splitSegments(entry.value);
    const candidates = isAllLines && rawTitle === undefined && segments.length >= 2 ? segments.slice(1) : segments;
    const effectiveTitleNorm =
      titleHeadNorm ?? (isAllLines && segments.length >= 2 ? normalizeText(segments[0]!) : undefined);
    for (const seg of candidates) {
      if (!isLikelyCompanySegment(seg, effectiveTitleNorm)) continue;
      const hasCue = seg.split(WHITESPACE_RUN_RE).some((w) => ENTITY_CUE_WORDS.has(w.toLowerCase().replace(/[.,]+$/, "")));
      const rank = (4 - entry.priority) * 10 + (hasCue ? 5 : 0);
      if (best === undefined || rank > best.rank) best = { key: entry.key, value: seg, rank };
    }
  }
  return best !== undefined ? { found: true, key: best.key, value: best.value } : { found: false };
}

function resolveEmbeddedSalary(record: JsonObject, titleKey: string | undefined): ResolvedRecordField {
  for (const entry of collectOrderedEntries(record, titleKey)) {
    const matched = extractSalaryFromText(entry.value);
    if (matched !== undefined) return { found: true, key: entry.key, value: matched };
  }
  return { found: false };
}

function extractDateFromText(text: string): string | undefined {
  const trimmed = text.trim();
  if (trimmed.length === 0 || ADDRESS_RE.test(trimmed)) return undefined;
  const calendarDates = extractDates(trimmed);
  if (calendarDates[0] !== undefined) return calendarDates[0].raw;
  const relative = extractRelativeTimes(trimmed);
  if (relative[0] !== undefined && relative[0].deltaSeconds <= 0) return relative[0].raw;
  const todayMatch = STANDALONE_TODAY_RE.exec(trimmed);
  if (todayMatch?.[1] !== undefined) return todayMatch[1];
  return undefined;
}

function resolveEmbeddedDate(record: JsonObject, titleKey: string | undefined): ResolvedRecordField {
  for (const entry of collectOrderedEntries(record, titleKey)) {
    const direct = extractDateFromText(entry.value);
    if (direct !== undefined) return { found: true, key: entry.key, value: direct };
    for (const seg of splitSegments(entry.value)) {
      const hit = extractDateFromText(seg);
      if (hit !== undefined) return { found: true, key: entry.key, value: hit };
    }
  }
  return { found: false };
}

function resolveEmbeddedRating(record: JsonObject, titleKey: string | undefined): ResolvedRecordField {
  for (const entry of collectOrderedEntries(record, titleKey)) {
    if (DATE_KEY_TOKEN_RE.test(entry.normKey)) continue;
    const ratings = extractRatings(entry.value);
    const first = ratings[0];
    if (first !== undefined && Number.isFinite(first.value)) {
      return { found: true, key: entry.key, value: first.value };
    }
  }
  return { found: false };
}

function resolveRawTitleCandidate(
  record: JsonObject,
  resolveTitle?: () => ResolvedRecordField
): ResolvedRecordField {
  const fromCaller = resolveTitle?.();
  if (fromCaller?.found && typeof fromCaller.value === "string" && fromCaller.value.trim().length > 0) {
    return fromCaller;
  }
  for (const [key, value] of Object.entries(record)) {
    if (DATA_ATTR_KEY_RE.test(key.trim()) || isAddressOrEmpty(value)) continue;
    if (isAllLinesKey(normalizeFieldKey(key))) {
      const head = extractDelimitedTitleHead((value as string).trim());
      if (head !== undefined) return { found: true, key, value: head.head };
    }
  }
  return { found: false };
}

/**
 * Extracts structured metadata fields (`brand`, `model`, `location`, `company`/`employer`/
 * `organization`/`schoolDistrict`/`hospital`/`university`/`agency`/`institution`,
 * `salary`/`compensation`/`pay`, `rating`, `postedDate`/`datePosted`/`date`/`published`/`created`)
 * from embedded title, paragraph, delimiter-separated, or prose record fields when no dedicated
 * source column matched. Pure, deterministic, zero domain-specific vocabulary, and strictly fail-closed.
 */
export function resolveEmbeddedRecordProseField(params: {
  readonly record: JsonObject;
  readonly equivKeys: readonly string[];
  readonly resolveTitle?: (() => ResolvedRecordField) | undefined;
}): ResolvedRecordField {
  const { record, equivKeys, resolveTitle } = params;
  const isBrand = matchesFieldKeys(equivKeys, BRAND_KEYS);
  const isModel = !isBrand && matchesFieldKeys(equivKeys, MODEL_KEYS);
  const isLocation = !isBrand && !isModel && matchesFieldKeys(equivKeys, LOCATION_KEYS, LOCATION_EXCLUDED_KEYS);
  const isCompany = !isBrand && !isModel && !isLocation && matchesFieldKeys(equivKeys, COMPANY_KEYS);
  const isSalary = !isBrand && !isModel && !isLocation && !isCompany && matchesFieldKeys(equivKeys, SALARY_KEYS);
  const isRating = !isBrand && !isModel && !isLocation && !isCompany && !isSalary && matchesFieldKeys(equivKeys, RATING_KEYS);
  const isDate = !isBrand && !isModel && !isLocation && !isCompany && !isSalary && !isRating && matchesFieldKeys(equivKeys, DATE_KEYS);
  if (!isBrand && !isModel && !isLocation && !isCompany && !isSalary && !isRating && !isDate) {
    return { found: false };
  }

  const cachedTitle = resolveRawTitleCandidate(record, resolveTitle);
  const titleKey = cachedTitle.found ? cachedTitle.key : undefined;
  const rawTitle = cachedTitle.found && typeof cachedTitle.value === "string" ? cachedTitle.value.trim() : undefined;

  if (isBrand) {
    if (rawTitle === undefined) return { found: false };
    const brand = extractBrandFromTitle(rawTitle);
    return brand !== undefined
      ? (titleKey !== undefined ? { found: true, key: titleKey, value: brand } : { found: true, value: brand })
      : { found: false };
  }

  if (isModel) {
    if (rawTitle === undefined) return { found: false };
    const head = extractDelimitedTitleHead(rawTitle)?.head ?? rawTitle;
    return titleKey !== undefined ? { found: true, key: titleKey, value: head } : { found: true, value: head };
  }

  if (isLocation) return resolveEmbeddedLocation(record, titleKey);
  if (isCompany) return resolveEmbeddedCompany(record, rawTitle, titleKey);
  if (isSalary) return resolveEmbeddedSalary(record, titleKey);
  if (isRating) return resolveEmbeddedRating(record, titleKey);
  return resolveEmbeddedDate(record, titleKey);
}

/**
 * Refines a resolved compound primary title (e.g. `"Role · Company · City, State"`) to its
 * leading title segment when `company` or `location` is also requested, and fills unresolved
 * embedded prose metadata fields without cloning `base` when nothing changes.
 */
export function withEmbeddedRecordProseFallbacks(
  record: JsonObject,
  fields: readonly string[],
  base: ReadonlyMap<string, ResolvedRecordField>,
  getEquivKeys: (field: string) => readonly string[],
  resolveTitle: () => ResolvedRecordField
): ReadonlyMap<string, ResolvedRecordField> {
  let out: Map<string, ResolvedRecordField> | undefined;
  let cachedTitle: ResolvedRecordField | undefined;
  let titleResolved = false;
  const lazyTitle = (): ResolvedRecordField => {
    if (!titleResolved) {
      titleResolved = true;
      cachedTitle = resolveTitle();
    }
    return cachedTitle!;
  };

  let requestsEntityOrLocation = false;
  for (const field of fields) {
    const equiv = getEquivKeys(field);
    if (
      matchesFieldKeys(equiv, COMPANY_KEYS) ||
      matchesFieldKeys(equiv, LOCATION_KEYS, LOCATION_EXCLUDED_KEYS)
    ) {
      requestsEntityOrLocation = true;
      break;
    }
  }

  for (const field of fields) {
    const current = (out ?? base).get(field);
    if (current?.found === true) {
      if (
        requestsEntityOrLocation &&
        matchesFieldKeys(getEquivKeys(field), PRIMARY_TITLE_KEYS) &&
        typeof current.value === "string"
      ) {
        const delimited = extractDelimitedTitleHead(current.value);
        if (delimited !== undefined) {
          out ??= new Map(base);
          out.set(field, { ...current, value: delimited.head });
        }
      }
      continue;
    }

    const equiv = getEquivKeys(field);
    if (requestsEntityOrLocation && matchesFieldKeys(equiv, PRIMARY_TITLE_KEYS)) {
      const fromAllLines = resolveRawTitleCandidate(record);
      if (fromAllLines.found) {
        out ??= new Map(base);
        out.set(field, fromAllLines);
        continue;
      }
    }

    const hit = resolveEmbeddedRecordProseField({
      record,
      equivKeys: equiv,
      resolveTitle: lazyTitle
    });
    if (!hit.found) continue;
    out ??= new Map(base);
    out.set(field, hit);
  }

  return out ?? base;
}
