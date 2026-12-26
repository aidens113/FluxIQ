import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { extractCurrencies, extractDates, extractDurations, extractRatings, extractRelativeTimes, extractTypedValues, lemmatizeToken } from "../grounding/index.ts";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import { getEquivalentFieldKeys, normalizeFieldKey, type FieldAliasIndex } from "./constraints.ts";
import { BYLINE_VALUE_RE, isAvailabilityRequestedField, scoreAvailabilityValue, scoreStandaloneCountValue } from "./field-match-extras.ts";
import { ADDRESS_SUFFIX_TOKENS, FALLBACK_MATCH_HELPERS, TRAILING_PAREN_RE, isActionAddress, isAddressLikeValue, isAllLinesKey, isNonActionAddress, matchesFieldTokenSet, normalizeComparisonText, tokenizeFieldKey } from "./field-match-fallbacks.ts";

/** Result of deterministic batch-level maximum-weight bipartite schema alignment. */
export type BatchSchemaAlignment = { readonly fieldToKey: ReadonlyMap<string, string>; readonly confidenceByField: ReadonlyMap<string, number> };

const MAX_BATCH_KEYS = 64;
const MAX_SAMPLE_ROWS = 64;
const MIN_ASSIGNMENT_SCORE = 260;
const CONFIDENCE_NORMALIZER = 700;
const MAX_PAIR_SCORE = 1_500;
const PRICE_ACTIVE_KEY_BONUS = 150;
const PRICE_ACTIVE_VALUE_BONUS = 160;
const PRICE_STRONG_COMPARE_PENALTY = 220;
const PRICE_LIST_COMPARE_PENALTY = 120;
const PRICE_COMPARE_VALUE_PENALTY = 100;
const HUNGARIAN_INF = 1_000_000_000;
const CONCISE_VALUE_MAX_CHARS = 32;
const CONCISE_DATE_MAX_CHARS = 40;
const CONCISE_AVAIL_MAX_CHARS = 48;
const CONCISE_TITLE_MAX_CHARS = 120;
const CONCISE_TITLE_MAX_WORDS = 16;
const PROSE_MIN_CHARS = 40;
const PROSE_MIN_WORDS = 6;
const MIN_DISTINCT_ROWS_FOR_BONUS = 4;
const MIN_PREFIX_MATCH_TOKEN_LEN = 4;
const LABELED_COUNT_SLACK_CHARS = 4;
const REG_TRAILING_PLURAL_S = /^((?:.+_)?[a-z][a-z0-9]+)_s$/;
const REG_DATA_ATTR_KEY = /^data[-_][a-z0-9]/i;
const REG_HEADING_LEVEL = /^h([1-6])$/;
const REG_PLAIN_NUMBER = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;
const REG_DECIMAL_NUMBER = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d+$/;
const REG_STANDALONE_YEAR = /^(?:19|20)\d{2}$/;
const REG_WORD_SPLIT = /\s+/;

const ADDRESS_FIELD_TOKENS = new Set(["url", "href", "link", "src", "uri", "address", "resource_ref", "source", "permalink"]);
export const PRICE_FIELD_TOKENS: ReadonlySet<string> = new Set(["price", "prices", "cost", "fee", "amount", "msrp"]);
export const COMPARE_PRICE_STRONG_TOKENS: ReadonlySet<string> = new Set("compare was old prev previous orig original msrp rrp regular reg retail struck strike strikethrough crossed before initial suggested".split(" "));
export const COMPARE_PRICE_LIST_TOKENS: ReadonlySet<string> = new Set(["list", "standard", "base"]);
export const ACTIVE_PRICE_TOKENS: ReadonlySet<string> = new Set("sale current now discount discounted final offer promo promotional special our member deal net effective actual".split(" "));
export const COMPARE_PRICE_VALUE_RE = /\b(?:was|compare(?:\s+at)?|orig(?:inal)?(?:\s+price)?|list\s+price|msrp|rrp|regular(?:\s+price)?|reg\.?\s+price|strikethrough|struck)\b/i;
export const ACTIVE_PRICE_VALUE_RE = /\b(?:sale|now|current|final|discount(?:ed)?|special|offer|promo)\b/i;

/** Active-vs-compare-at price classification flags derived from tokenized field keys. */
export type PriceTokenFlags = {
  readonly hasActiveKey: boolean;
  readonly hasStrongCompareKey: boolean;
  readonly hasListCompareKey: boolean;
};

/** Classifies tokenized field keys into active-price vs strong/list compare-at price flags. */
export function classifyPriceKeyTokens(keyTokens: readonly string[]): PriceTokenFlags {
  let hasActiveKey = false;
  let hasStrongCompareKey = false;
  let hasListCompareKey = false;
  for (const tok of keyTokens) {
    if (ACTIVE_PRICE_TOKENS.has(tok)) hasActiveKey = true;
    if (COMPARE_PRICE_STRONG_TOKENS.has(tok)) hasStrongCompareKey = true;
    if (COMPARE_PRICE_LIST_TOKENS.has(tok)) hasListCompareKey = true;
  }
  return { hasActiveKey, hasStrongCompareKey, hasListCompareKey };
}

/** Returns true when normalized equivalent keys represent a generic (non-compare-at) price field. */
export function isGenericPriceField(equivKeys: readonly string[], primaryKey = equivKeys[0] ?? ""): boolean {
  if (!matchesFieldTokenSet(equivKeys, PRICE_FIELD_TOKENS, PRICE_FIELD_TOKENS)) return false;
  const flags = classifyPriceKeyTokens(tokenizeFieldKey(primaryKey));
  return !flags.hasStrongCompareKey && !flags.hasListCompareKey;
}
const RATING_FIELD_TOKENS = new Set(["rating", "ratings", "star_rating"]);
const DATE_FIELD_TOKENS = new Set("date published publish published_at submitted submitted_date released release release_date launch_date first_published created created_at updated updated_at announced".split(" "));
const GENERIC_DATE_TOKENS = new Set(["date", "at", "on", "time", "timestamp", "year"]);
const DURATION_FIELD_TOKENS = new Set(["duration", "runtime", "elapsed", "length"]);
const COUNT_FIELD_TOKENS = new Set("downloads download views view stars star reviews review upvotes upvote votes vote installs install followers follower likes like forks fork subscribers subscriber watchers watcher comments comment replies reply points point".split(" "));
const PROSE_FIELD_TOKENS = new Set("description summary abstract excerpt overview synopsis rationale citation reason motivation".split(" "));
const AUTHOR_FIELD_TOKENS = new Set(["author", "creator", "byline", "publisher", "maintainer", "writer", "owner"]);
const TITLE_FIELD_TOKENS = new Set(["title", "name", "heading", "label", "subject"]);
const TITLE_KEY_GUARD_TOKENS = new Set(["title", "name", "heading", "label", "subject", "term", "dt", "h1", "h2", "h3", "h4", "h5", "h6"]);
type ColumnProfile = {
  readonly rawKey: string; readonly normKey: string; readonly strippedNormKey: string; readonly compactKey: string;
  readonly keyTokens: readonly string[]; readonly keyLemmas: readonly string[]; readonly allLines: boolean;
  readonly isDataAttr: boolean; readonly hasAddressSuffix: boolean; readonly tooltipKind: "none" | "generic" | "widget";
  readonly nonNullCount: number; readonly coverage: number; readonly pureCurrencyRatio: number; readonly positiveCurrencyRatio: number;
  readonly activePriceValueRatio: number; readonly comparePriceValueRatio: number;
  readonly pureRatingRatio: number; readonly plainRatingNumRatio: number; readonly pureDateRatio: number;
  readonly yearRatio: number; readonly pureDurationRatio: number; readonly addressRatio: number;
  readonly nonActionAddressRatio: number; readonly actionAddressRatio: number; readonly pureCountRatio: number;
  readonly numericRatio: number; readonly hasDecimalNumeric: boolean; readonly availabilityRatio: number;
  readonly bylineRatio: number; readonly trailingColonRatio: number;
  readonly proseRatio: number; readonly conciseTitleRatio: number; readonly distinctRatio: number;
  readonly labeledUnitCounts: ReadonlyMap<string, number>;
};
type FieldMetadata = {
  readonly rawField: string; readonly primaryNorm: string; readonly primaryCompact: string;
  readonly equivKeys: readonly string[]; readonly equivTokens: readonly (readonly string[])[];
  readonly equivLemmas: readonly (readonly string[])[]; readonly countUnitLemmas: ReadonlySet<string>;
  readonly explicitDataAttr: boolean; readonly isAddress: boolean; readonly isPrice: boolean; readonly isGenericPrice: boolean;
  readonly isRating: boolean; readonly isDate: boolean; readonly isCompoundDate: boolean;
  readonly allowYearFallback: boolean; readonly isDuration: boolean; readonly isAvailability: boolean;
  readonly isAuthor: boolean; readonly isCount: boolean; readonly isProse: boolean; readonly isTitleLike: boolean;
};

const isPresentBatchValue = (v: JsonValue | undefined): v is JsonValue =>
  v !== undefined && v !== null && !(typeof v === "string" && v.trim().length === 0);
const compactId = (key: string): string => key.replace(/_/g, "");
const stripPluralS = (key: string): string => REG_TRAILING_PLURAL_S.exec(key)?.[1] ?? key;
const positionBonus = (endIdx: number, len: number): number => (endIdx === len ? 60 : Math.round((endIdx / len) * 40));

function collectSampledRows(rows: readonly JsonObject[]): readonly JsonObject[] {
  if (rows.length <= MAX_SAMPLE_ROWS) return rows;
  return Array.from({ length: MAX_SAMPLE_ROWS }, (_, i) => rows[Math.round((i * (rows.length - 1)) / (MAX_SAMPLE_ROWS - 1))]!);
}

function keyMatchesAnyFieldToken(rawKey: string, fieldMetas: readonly FieldMetadata[]): boolean {
  const norm = normalizeFieldKey(rawKey);
  const compact = compactId(norm);
  const tokens = tokenizeFieldKey(rawKey, false);
  const tokenSet = new Set([...tokens, ...tokens.map(lemmatizeToken)]);
  for (const meta of fieldMetas) {
    if (rawKey === meta.rawField || norm === meta.primaryNorm || compact === meta.primaryCompact) return true;
    for (const eq of meta.equivKeys) if (norm === eq || compact === compactId(eq)) return true;
    for (const parts of meta.equivLemmas) if (parts.length > 0 && parts.every((tok) => tokenSet.has(tok))) return true;
    for (const token of tokens) if (meta.primaryNorm.length >= MIN_PREFIX_MATCH_TOKEN_LEN && token.includes(meta.primaryNorm)) return true;
  }
  return false;
}

function collectBatchKeys(sampledRows: readonly JsonObject[], fieldMetas: readonly FieldMetadata[]): readonly string[] {
  const counts = new Map<string, number>();
  for (const row of sampledRows) for (const [key, value] of Object.entries(row)) if (isPresentBatchValue(value)) counts.set(key, (counts.get(key) ?? 0) + 1);
  const allKeys = [...counts.keys()];
  if (allKeys.length <= MAX_BATCH_KEYS) return allKeys.sort(compareCodeUnits);
  const allowData = fieldMetas.some((m) => m.explicitDataAttr);
  const priority = new Map<string, number>(allKeys.map((key) => [key, !allowData && REG_DATA_ATTR_KEY.test(key.trim()) ? -1 : keyMatchesAnyFieldToken(key, fieldMetas) ? 1 : 0]));
  return allKeys.sort((a, b) => ((priority.get(b) ?? 0) - (priority.get(a) ?? 0)) || ((counts.get(b) ?? 0) - (counts.get(a) ?? 0)) || compareCodeUnits(a, b)).slice(0, MAX_BATCH_KEYS).sort(compareCodeUnits);
}

const isPlainRatingNumber = (v: JsonValue): boolean =>
  typeof v === "number" ? Number.isFinite(v) && v >= 0 && v <= 10 : typeof v === "string" && REG_PLAIN_NUMBER.test(v.trim()) && Number(v.trim().replace(/,/g, "")) >= 0 && Number(v.trim().replace(/,/g, "")) <= 10;
const isPureYearValue = (v: JsonValue): boolean =>
  typeof v === "number" ? Number.isInteger(v) && v >= 1900 && v <= 2099 : typeof v === "string" && REG_STANDALONE_YEAR.test(v.trim());

function profileBatchColumn(rawKey: string, sampledRows: readonly JsonObject[]): ColumnProfile {
  const normKey = normalizeFieldKey(rawKey);
  const strippedNormKey = normalizeFieldKey(rawKey.replace(TRAILING_PAREN_RE, ""));
  const isDataAttr = REG_DATA_ATTR_KEY.test(rawKey.trim());
  const keyTokens = tokenizeFieldKey(rawKey, isDataAttr);
  const keyLemmas = keyTokens.map(lemmatizeToken);
  const lastToken = keyTokens.at(-1);
  const hasAddressSuffix = lastToken !== undefined && ADDRESS_SUFFIX_TOKENS.has(lastToken);
  let sampleVal: JsonValue | undefined;
  const s = { nonNull: 0, curr: 0, posCurr: 0, actPriceVal: 0, cmpPriceVal: 0, rate: 0, plainRate: 0, date: 0, year: 0, dur: 0, addr: 0, nonActAddr: 0, actAddr: 0, cnt: 0, num: 0, hasDec: false, avail: 0, byline: 0, colon: 0, prose: 0, title: 0 };
  const distinct = new Set<string>();
  const labeledUnitCounts = new Map<string, number>();
  for (const row of sampledRows) {
    if (!Object.hasOwn(row, rawKey) || !isPresentBatchValue(row[rawKey])) continue;
    const value = row[rawKey]!;
    if (sampleVal === undefined) sampleVal = value;
    s.nonNull += 1;
    distinct.add(typeof value === "string" ? normalizeComparisonText(value) : String(value));
    if (isPureYearValue(value)) s.year += 1;
    if (isPlainRatingNumber(value)) s.plainRate += 1;
    const isNum = typeof value === "number" ? Number.isFinite(value) : REG_PLAIN_NUMBER.test(String(value).trim());
    if (isNum) {
      s.num += 1;
      if (typeof value === "number" ? !Number.isInteger(value) : REG_DECIMAL_NUMBER.test(String(value).trim())) s.hasDec = true;
    }
    if (scoreStandaloneCountValue(value) > 0) s.cnt += 1;
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (isAddressLikeValue(trimmed)) {
      s.addr += 1;
      if (isNonActionAddress(trimmed)) s.nonActAddr += 1;
      else if (isActionAddress(trimmed)) s.actAddr += 1;
      continue;
    }
    const len = trimmed.length;
    if (trimmed.endsWith(":")) s.colon += 1;
    if (len <= CONCISE_TITLE_MAX_CHARS && BYLINE_VALUE_RE.test(trimmed)) s.byline += 1;
    const hasDigit = /\d/.test(trimmed);
    const availRank = len <= CONCISE_AVAIL_MAX_CHARS ? scoreAvailabilityValue(trimmed) : 0;
    if (availRank > 0) s.avail += 1;
    let typed = false;
    if (hasDigit && len <= CONCISE_VALUE_MAX_CHARS) {
      const currencies = extractCurrencies(trimmed);
      if (currencies.length > 0) {
        s.curr += 1;
        if (currencies.some((c) => c.amount > 0)) s.posCurr += 1;
        if (ACTIVE_PRICE_VALUE_RE.test(trimmed)) s.actPriceVal += 1;
        else if (COMPARE_PRICE_VALUE_RE.test(trimmed)) s.cmpPriceVal += 1;
        typed = true;
      }
      if (extractRatings(trimmed).length > 0) {
        s.rate += 1;
        typed = true;
      }
    }
    if (hasDigit && len <= CONCISE_DATE_MAX_CHARS) {
      if (extractRelativeTimes(trimmed).length > 0 || extractDates(trimmed).length > 0) {
        s.date += 1;
        typed = true;
      } else if (extractDurations(trimmed)[0]?.raw === trimmed) {
        s.dur += 1;
        typed = true;
      }
    }
    if (hasDigit && len <= CONCISE_AVAIL_MAX_CHARS) {
      const counts = extractTypedValues(trimmed).counts;
      if (counts.length === 1 && counts[0] !== undefined && counts[0].raw.length >= len - LABELED_COUNT_SLACK_CHARS) {
        const unit = lemmatizeToken(counts[0].unit);
        labeledUnitCounts.set(unit, (labeledUnitCounts.get(unit) ?? 0) + 1);
        typed = true;
      }
    }
    const words = trimmed.split(REG_WORD_SPLIT).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
    if (len >= PROSE_MIN_CHARS && words >= PROSE_MIN_WORDS && !typed) s.prose += 1;
    if (!typed && availRank === 0 && !isNum && !isPureYearValue(trimmed) && scoreStandaloneCountValue(trimmed) === 0 &&
        len >= 2 && len <= CONCISE_TITLE_MAX_CHARS && words <= CONCISE_TITLE_MAX_WORDS && /\p{L}/u.test(trimmed)) s.title += 1;
  }

  const d = Math.max(1, s.nonNull);
  const tooltipKind = sampleVal !== undefined ? FALLBACK_MATCH_HELPERS.classifyTooltipTitleKey(keyTokens, sampleVal) : "none";
  return {
    rawKey, normKey, strippedNormKey, compactKey: compactId(normKey), keyTokens, keyLemmas,
    allLines: isAllLinesKey(normKey), isDataAttr, hasAddressSuffix, tooltipKind, nonNullCount: s.nonNull,
    coverage: sampledRows.length > 0 ? s.nonNull / sampledRows.length : 0,
    pureCurrencyRatio: s.curr / d, positiveCurrencyRatio: s.posCurr / d,
    activePriceValueRatio: s.actPriceVal / d, comparePriceValueRatio: s.cmpPriceVal / d,
    pureRatingRatio: s.rate / d, plainRatingNumRatio: s.plainRate / d,
    pureDateRatio: s.date / d, yearRatio: s.year / d, pureDurationRatio: s.dur / d,
    addressRatio: s.addr / d, nonActionAddressRatio: s.nonActAddr / d, actionAddressRatio: s.actAddr / d,
    pureCountRatio: s.cnt / d, numericRatio: s.num / d, hasDecimalNumeric: s.hasDec,
    availabilityRatio: s.avail / d, bylineRatio: s.byline / d, trailingColonRatio: s.colon / d,
    proseRatio: s.prose / d, conciseTitleRatio: s.title / d,
    distinctRatio: distinct.size / d, labeledUnitCounts
  };
}

function buildFieldMetadata(rawField: string, aliasIndex?: FieldAliasIndex): FieldMetadata {
  const primaryNorm = normalizeFieldKey(rawField);
  const baseEquiv = getEquivalentFieldKeys(rawField, aliasIndex);
  const pluralBase = stripPluralS(primaryNorm);
  const equivKeys = pluralBase.length > 0 && !baseEquiv.includes(pluralBase)
    ? [...baseEquiv, ...getEquivalentFieldKeys(pluralBase, aliasIndex).filter((k) => !baseEquiv.includes(k))] : baseEquiv;
  const equivTokens = equivKeys.map((eq) => tokenizeFieldKey(eq));
  const equivLemmas = equivTokens.map((parts) => parts.map(lemmatizeToken));
  const countUnitLemmas = new Set<string>();
  for (const tokens of equivTokens) {
    if (tokens.length === 1 && tokens[0] !== undefined) {
      countUnitLemmas.add(tokens[0]);
      countUnitLemmas.add(lemmatizeToken(tokens[0]));
    }
  }
  const primaryTokens = tokenizeFieldKey(rawField);
  const lastTok = primaryTokens.at(-1);
  const isCompoundDate = primaryTokens.length >= 2 && (lastTok === "date" || lastTok === "at" || lastTok === "on") &&
    primaryTokens.some((tok) => tok.length >= 3 && !GENERIC_DATE_TOKENS.has(tok));
  const isCount = matchesFieldTokenSet(equivKeys, COUNT_FIELD_TOKENS, COUNT_FIELD_TOKENS) ||
    equivKeys.map((k) => tokenizeFieldKey(k)).some((t) => t.length >= 2 && t.at(-1) === "count" && COUNT_FIELD_TOKENS.has(t.at(-2) ?? ""));
  const isPrice = matchesFieldTokenSet(equivKeys, PRICE_FIELD_TOKENS, PRICE_FIELD_TOKENS);
  const isGenericPrice = isGenericPriceField(equivKeys, primaryNorm);
  return {
    rawField, primaryNorm, primaryCompact: compactId(primaryNorm), equivKeys, equivTokens, equivLemmas, countUnitLemmas,
    explicitDataAttr: equivKeys.some((eq) => eq.startsWith("data_")),
    isAddress: matchesFieldTokenSet(equivKeys, ADDRESS_FIELD_TOKENS, ADDRESS_FIELD_TOKENS),
    isPrice,
    isGenericPrice,
    isRating: matchesFieldTokenSet(equivKeys, RATING_FIELD_TOKENS, RATING_FIELD_TOKENS),
    isDate: matchesFieldTokenSet(equivKeys, DATE_FIELD_TOKENS, DATE_FIELD_TOKENS),
    isCompoundDate,
    allowYearFallback: primaryNorm === "first_published" || primaryNorm.includes("first_published") || primaryTokens.includes("year"),
    isDuration: matchesFieldTokenSet(equivKeys, DURATION_FIELD_TOKENS, DURATION_FIELD_TOKENS),
    isAvailability: isAvailabilityRequestedField(equivKeys, tokenizeFieldKey),
    isAuthor: matchesFieldTokenSet(equivKeys, AUTHOR_FIELD_TOKENS, AUTHOR_FIELD_TOKENS),
    isCount,
    isProse: matchesFieldTokenSet(equivKeys, PROSE_FIELD_TOKENS, PROSE_FIELD_TOKENS),
    isTitleLike: matchesFieldTokenSet(equivKeys, TITLE_FIELD_TOKENS, TITLE_FIELD_TOKENS)
  };
}

function scoreLexicalMatch(meta: FieldMetadata, col: ColumnProfile): number {
  if (col.isDataAttr && !meta.explicitDataAttr) return -1;
  const isExactRaw = col.rawKey === meta.rawField;
  if (!isExactRaw) {
    if ((col.hasAddressSuffix && !meta.isAddress && col.addressRatio >= 0.5) ||
        (col.hasAddressSuffix && meta.isAddress && col.addressRatio < 0.5) ||
        (!meta.isAddress && col.addressRatio >= 0.5)) return -1;
    if (meta.isTitleLike && col.tooltipKind === "widget") return -1;
  }
  const matchesPrimary = col.normKey === meta.primaryNorm || col.strippedNormKey === meta.primaryNorm || stripPluralS(col.strippedNormKey) === meta.primaryNorm;
  if (meta.isCompoundDate && !matchesPrimary) return -1;
  if (isExactRaw) return 600;
  if (matchesPrimary) return 560;
  if (meta.primaryCompact.length > 0 && col.compactKey === meta.primaryCompact) return 540;
  for (let i = 1; i < meta.equivKeys.length; i += 1) {
    const eq = meta.equivKeys[i]!;
    if (col.normKey === eq || col.strippedNormKey === eq || stripPluralS(col.strippedNormKey) === eq) return 480 - Math.min(20, i);
  }
  for (let i = 1; i < meta.equivKeys.length; i += 1) {
    const compact = compactId(meta.equivKeys[i]!);
    if (compact.length > 0 && col.compactKey === compact) return 460 - Math.min(20, i);
  }
  let best = -1;
  const { keyTokens, keyLemmas } = col;
  for (let eqIdx = 0; eqIdx < meta.equivTokens.length; eqIdx += 1) {
    const reqTokens = meta.equivTokens[eqIdx]!;
    const reqLemmas = meta.equivLemmas[eqIdx]!;
    if (reqTokens.length === 0) continue;
    const isPrimary = eqIdx === 0;
    const penalty = isPrimary ? 0 : Math.min(20, eqIdx);
    for (let start = 0; start + reqTokens.length <= keyTokens.length; start += 1) {
      let exact = true;
      let matched = true;
      for (let off = 0; off < reqTokens.length; off += 1) {
        if (keyTokens[start + off] === reqTokens[off]) continue;
        exact = false;
        if (keyLemmas[start + off] !== reqLemmas[off]) {
          matched = false;
          break;
        }
      }
      if (!matched) continue;
      const base = isPrimary ? (exact ? 440 : 410) : exact ? 340 : 310;
      const score = base + positionBonus(start + reqTokens.length, keyTokens.length) - Math.min(32, (keyTokens.length - reqTokens.length) * 8) - penalty;
      if (score > best) best = score;
    }
    if (reqTokens.length === 1 && reqTokens[0]!.length >= MIN_PREFIX_MATCH_TOKEN_LEN) {
      const reqTok = reqTokens[0]!;
      for (let idx = 0; idx < keyTokens.length; idx += 1) {
        const keyTok = keyTokens[idx]!;
        if (keyTok.length <= reqTok.length) continue;
        const base = keyTok.startsWith(reqTok) ? (isPrimary ? 340 : 240) : keyTok.endsWith(reqTok) ? (isPrimary ? 280 : 190) : -1;
        if (base >= 0) best = Math.max(best, base + positionBonus(idx + 1, keyTokens.length) - penalty);
      }
    }
  }
  if (best < 0 && meta.isAddress && col.hasAddressSuffix && col.addressRatio >= 0.5) best = 220;
  if (best < 0 && meta.isTitleLike && !col.allLines && col.addressRatio < 0.5) {
    for (let idx = 0; idx < keyTokens.length; idx += 1) {
      const hm = REG_HEADING_LEVEL.exec(keyTokens[idx]!);
      if (hm !== null) best = Math.max(best, 260 - Number(hm[1]) * 5 + positionBonus(idx + 1, keyTokens.length));
      else if (keyTokens.length === 1 && (keyTokens[0] === "term" || keyTokens[0] === "dt")) best = 260;
    }
  }
  if (best > 0 && meta.isTitleLike && col.tooltipKind === "generic") best -= 300;
  return best > 0 && col.allLines ? best - 60 : best;
}

function scoreSemanticPosterior(meta: FieldMetadata, col: ColumnProfile, lexicalScore: number): number {
  const conflict = col.pureCurrencyRatio >= 0.5 || col.pureRatingRatio >= 0.5 || col.pureDateRatio >= 0.5 || col.addressRatio >= 0.5 || col.proseRatio >= 0.5;
  if (meta.isAddress) return Math.round(col.nonActionAddressRatio * 280 - col.actionAddressRatio * 140) - (col.addressRatio === 0 && lexicalScore < 500 ? 120 : 0);
  if (meta.isPrice) {
    let s = Math.round(col.pureCurrencyRatio * 300) + Math.round(col.positiveCurrencyRatio * 60);
    if (col.pureCurrencyRatio >= 0.5 && col.positiveCurrencyRatio === 0) s -= 80;
    if (col.pureCurrencyRatio < 0.5 && col.numericRatio > 0 && col.yearRatio < 0.5 && col.pureRatingRatio < 0.5) s += Math.round(col.numericRatio * (col.hasDecimalNumeric ? 90 : 50));
    return s - (col.pureRatingRatio >= 0.5 || col.pureDateRatio >= 0.5 || col.addressRatio >= 0.5 || col.proseRatio >= 0.5 ? 180 : 0);
  }
  if (meta.isRating) {
    let s = Math.round(col.pureRatingRatio * 300);
    if (col.pureRatingRatio === 0 && col.plainRatingNumRatio > 0 && col.pureCurrencyRatio < 0.5 && col.yearRatio < 0.5) s += Math.round(col.plainRatingNumRatio * 140);
    return s - (col.pureCurrencyRatio >= 0.5 || col.pureDateRatio >= 0.5 || col.addressRatio >= 0.5 || col.proseRatio >= 0.5 ? 180 : 0);
  }
  if (meta.isDate) {
    const base = lexicalScore > 0 || !meta.isCompoundDate ? Math.round(col.pureDateRatio * 280) + (meta.allowYearFallback && col.pureDateRatio < 0.5 ? Math.round(col.yearRatio * 200) : 0) : 0;
    return base - (col.pureCurrencyRatio >= 0.5 || col.pureRatingRatio >= 0.5 || col.addressRatio >= 0.5 || col.proseRatio >= 0.5 ? 180 : 0);
  }
  if (meta.isDuration) return Math.round(col.pureDurationRatio * 280) - (col.proseRatio >= 0.5 || col.pureCurrencyRatio >= 0.5 || col.addressRatio >= 0.5 ? 180 : 0);
  if (meta.isAvailability) return Math.round(col.availabilityRatio * 280) - (conflict ? 180 : 0);
  if (meta.isAuthor) return Math.round(col.bylineRatio * 300) - (conflict ? 180 : 0);
  if (meta.isCount) {
    let unitSum = 0;
    for (const unit of meta.countUnitLemmas) unitSum += col.labeledUnitCounts.get(unit) ?? 0;
    const unitRatio = Math.min(1, unitSum / Math.max(1, col.nonNullCount));
    const base = unitRatio > 0 ? Math.round(unitRatio * 280) : lexicalScore > 0 && col.pureCountRatio > 0 ? Math.round(col.pureCountRatio * 180) : 0;
    return base - (conflict || col.yearRatio >= 0.5 ? 180 : 0);
  }
  if (meta.isProse) {
    const looksLikeTitle = col.keyTokens.some((tok) => TITLE_KEY_GUARD_TOKENS.has(tok));
    const base = lexicalScore > 0 || (!col.allLines && !looksLikeTitle) ? Math.round(col.proseRatio * 260) : 0;
    return base - (col.proseRatio === 0 && lexicalScore < 480 ? 120 : 0);
  }
  if (meta.isTitleLike) {
    if (col.tooltipKind === "widget") return -180;
    const isBoilerplateLabel = col.trailingColonRatio >= 0.5 || (col.nonNullCount >= MIN_DISTINCT_ROWS_FOR_BONUS && col.distinctRatio <= 0.15);
    const base = Math.round(col.conciseTitleRatio * 160) + (col.nonNullCount >= MIN_DISTINCT_ROWS_FOR_BONUS ? Math.round(col.distinctRatio * 40) : 0);
    const bad = col.pureCurrencyRatio >= 0.5 || col.pureRatingRatio >= 0.5 || col.pureDateRatio >= 0.5 || col.addressRatio >= 0.5 || col.availabilityRatio >= 0.5 || col.pureCountRatio >= 0.8;
    return base - (col.proseRatio >= 0.7 && lexicalScore < 500 ? 140 : 0) - (bad ? 160 : 0) - (isBoilerplateLabel ? 400 : 0);
  }
  return 0;
}

function scorePricePreference(meta: FieldMetadata, col: ColumnProfile): number {
  if (!meta.isGenericPrice) return 0;
  const hasPriceValue = col.pureCurrencyRatio >= 0.5 || (col.numericRatio >= 0.5 && col.yearRatio < 0.5 && col.pureRatingRatio < 0.5);
  const flags = classifyPriceKeyTokens(col.keyTokens);
  const hasActiveKey = hasPriceValue && flags.hasActiveKey;
  const hasStrongCompare = flags.hasStrongCompareKey;
  const hasListCompare = flags.hasListCompareKey;
  let adj = (hasActiveKey ? PRICE_ACTIVE_KEY_BONUS : 0) - (hasStrongCompare ? PRICE_STRONG_COMPARE_PENALTY : 0) - (hasListCompare ? PRICE_LIST_COMPARE_PENALTY : 0);
  if (hasPriceValue) adj += Math.round(col.activePriceValueRatio * PRICE_ACTIVE_VALUE_BONUS);
  return adj - Math.round(col.comparePriceValueRatio * PRICE_COMPARE_VALUE_PENALTY);
}

function solveHungarianMinCost(cost: readonly Int32Array[], n: number, m: number): Int32Array {
  const u = new Int32Array(n + 1);
  const v = new Int32Array(m + 1);
  const p = new Int32Array(m + 1);
  const way = new Int32Array(m + 1);
  const minv = new Int32Array(m + 1);
  const used = new Uint8Array(m + 1);
  for (let i = 1; i <= n; i += 1) {
    p[0] = i;
    let j0 = 0;
    minv.fill(HUNGARIAN_INF);
    used.fill(0);
    do {
      used[j0] = 1;
      const i0 = p[j0]!;
      const rowCost = cost[i0 - 1]!;
      let delta = HUNGARIAN_INF;
      let j1 = 0;
      for (let j = 1; j <= m; j += 1) {
        if (used[j] === 1) continue;
        const cur = rowCost[j - 1]! - u[i0]! - v[j]!;
        if (cur < minv[j]!) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j]! < delta) {
          delta = minv[j]!;
          j1 = j;
        }
      }
      for (let j = 0; j <= m; j += 1) {
        if (used[j] === 1) {
          u[p[j]!] = u[p[j]!]! + delta;
          v[j] = v[j]! - delta;
        } else minv[j] = minv[j]! - delta;
      }
      j0 = j1;
    } while (p[j0]! !== 0);
    do {
      const j1 = way[j0]!;
      p[j0] = p[j1]!;
      j0 = j1;
    } while (j0 !== 0);
  }
  const rowToCol = new Int32Array(n).fill(-1);
  for (let j = 1; j <= m; j += 1) if (p[j]! > 0) rowToCol[p[j]! - 1] = j - 1;
  return rowToCol;
}

function solveMaxWeightAssignment(weights: readonly Int32Array[], rowCount: number, colCount: number): Int32Array {
  const result = new Int32Array(rowCount).fill(-1);
  let maxWeight = 0;
  for (let i = 0; i < rowCount; i += 1) {
    for (let j = 0; j < colCount; j += 1) if (weights[i]![j]! > maxWeight) maxWeight = weights[i]![j]!;
  }
  if (maxWeight <= 0) return result;
  if (rowCount <= colCount) return solveHungarianMinCost(weights.map((row) => row.map((w) => maxWeight - w)), rowCount, colCount);
  const transposed: Int32Array[] = [];
  for (let j = 0; j < colCount; j += 1) {
    const out = new Int32Array(rowCount);
    for (let i = 0; i < rowCount; i += 1) out[i] = maxWeight - weights[i]![j]!;
    transposed.push(out);
  }
  const colToRow = solveHungarianMinCost(transposed, colCount, rowCount);
  for (let j = 0; j < colCount; j += 1) if (colToRow[j]! >= 0) result[colToRow[j]!] = j;
  return result;
}

/** Deterministic collision-free 1-to-1 global mapping from requested fields to batch keys via Kuhn-Munkres. */
export function alignBatchSchema(requestedFields: readonly string[], rows: readonly JsonObject[], aliasIndex?: FieldAliasIndex): BatchSchemaAlignment {
  const fieldToKey = new Map<string, string>();
  const confidenceByField = new Map<string, number>();
  if (requestedFields.length === 0 || rows.length === 0) return { fieldToKey, confidenceByField };
  const uniqueFields = [...new Set(requestedFields.filter((f) => f.length > 0))];
  if (uniqueFields.length === 0) return { fieldToKey, confidenceByField };

  const sampledRows = collectSampledRows(rows);
  const fieldMetas = uniqueFields.map((field) => buildFieldMetadata(field, aliasIndex));
  const batchKeys = collectBatchKeys(sampledRows, fieldMetas);
  if (batchKeys.length === 0) return { fieldToKey, confidenceByField };

  const profiles = batchKeys.map((key) => profileBatchColumn(key, sampledRows));
  const weights: Int32Array[] = fieldMetas.map((meta) => {
    const rowWeights = new Int32Array(profiles.length);
    for (let j = 0; j < profiles.length; j += 1) {
      const col = profiles[j]!;
      const lexical = scoreLexicalMatch(meta, col);
      const blocked = (lexical < 0 && (col.isDataAttr || col.hasAddressSuffix || meta.isCompoundDate || (meta.isTitleLike && col.tooltipKind === "widget"))) ||
        (col.rawKey !== meta.rawField && !meta.isAddress && col.addressRatio >= 0.5);
      if (blocked) continue;
      const effectiveLexical = Math.max(0, lexical);
      const semantic = scoreSemanticPosterior(meta, col, effectiveLexical);
      if (effectiveLexical === 0 && semantic < 200) continue;
      const rawTotal = effectiveLexical + semantic + Math.round(col.coverage * 100);
      const priceAdj = scorePricePreference(meta, col);
      const adjusted = rawTotal >= MIN_ASSIGNMENT_SCORE && priceAdj < 0 ? Math.max(MIN_ASSIGNMENT_SCORE, rawTotal + priceAdj) : rawTotal + priceAdj;
      const total = Math.min(MAX_PAIR_SCORE, Math.max(0, adjusted));
      if (total >= MIN_ASSIGNMENT_SCORE) rowWeights[j] = total;
    }
    return rowWeights;
  });

  const assigned = solveMaxWeightAssignment(weights, uniqueFields.length, batchKeys.length);
  for (let i = 0; i < uniqueFields.length; i += 1) {
    const colIndex = assigned[i]!;
    if (colIndex < 0 || weights[i]![colIndex]! < MIN_ASSIGNMENT_SCORE) continue;
    fieldToKey.set(uniqueFields[i]!, batchKeys[colIndex]!);
    confidenceByField.set(uniqueFields[i]!, Math.min(1, Math.round((weights[i]![colIndex]! / CONFIDENCE_NORMALIZER) * 1_000) / 1_000));
  }
  return { fieldToKey, confidenceByField };
}
