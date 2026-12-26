import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { normalizeFieldKey } from "./constraints.ts";
import type {
  IndexedRecordEntries,
  PrimaryTitleMatch,
  ResolvedRecordField
} from "./field-match-fallbacks.ts";
import {
  resolveEmbeddedRecordProseField,
  withEmbeddedRecordProseFallbacks
} from "./record-prose-match.ts";

export { resolveEmbeddedRecordProseField, withEmbeddedRecordProseFallbacks };

export const AVAILABILITY_PRIMARY_KEYS = [
  "availability",
  "available",
  "stock",
  "in_stock",
  "out_of_stock",
  "inventory",
  "stock_status"
] as const;

export const AVAILABILITY_STATUS_FALLBACK_KEYS = ["status"] as const;

const AVAILABILITY_FIELD_TOKENS: ReadonlySet<string> = new Set(AVAILABILITY_PRIMARY_KEYS);

const TITLE_FAMILY_KEYS = [
  "title", "name", "heading", "label", "subject", "path", "term", "dt", "code_a"
] as const;
const REFERENCE_ENTRY_FAMILY_KEYS = [
  "name", "title", "heading", "term", "dt", "code_a", "label", "subject", "code"
] as const;
const DATE_FAMILY_KEYS = [
  "date", "published_at", "published", "updated_at", "created_at", "release_date", "launch_date", "submitted_date"
] as const;
const ID_FAMILY_KEYS = ["id", "identifier", "code", "number", "num"] as const;
export const AUTHOR_FAMILY_KEYS = ["author", "publisher", "maintainer", "creator", "owner", "username", "user"] as const;
const PROSE_FAMILY_KEYS = [
  "description", "summary", "synopsis", "excerpt", "overview", "abstract",
  "rationale", "citation", "reason", "motivation"
] as const;
const RATIONALE_FAMILY_KEYS = [
  "rationale", "citation", "reason", "motivation",
  "description", "summary", "synopsis", "excerpt", "overview", "abstract"
] as const;

export const SEMANTIC_HEAD_NOUN_EXPANSIONS: Readonly<Record<string, readonly string[]>> = {
  name: TITLE_FAMILY_KEYS, title: TITLE_FAMILY_KEYS, heading: TITLE_FAMILY_KEYS,
  label: TITLE_FAMILY_KEYS, subject: TITLE_FAMILY_KEYS, path: TITLE_FAMILY_KEYS,
  option: REFERENCE_ENTRY_FAMILY_KEYS, flag: REFERENCE_ENTRY_FAMILY_KEYS,
  setting: REFERENCE_ENTRY_FAMILY_KEYS, parameter: REFERENCE_ENTRY_FAMILY_KEYS,
  param: REFERENCE_ENTRY_FAMILY_KEYS, property: REFERENCE_ENTRY_FAMILY_KEYS,
  prop: REFERENCE_ENTRY_FAMILY_KEYS, directive: REFERENCE_ENTRY_FAMILY_KEYS,
  command: REFERENCE_ENTRY_FAMILY_KEYS, keyword: REFERENCE_ENTRY_FAMILY_KEYS,
  symbol: REFERENCE_ENTRY_FAMILY_KEYS, function: REFERENCE_ENTRY_FAMILY_KEYS,
  method: REFERENCE_ENTRY_FAMILY_KEYS, formula: REFERENCE_ENTRY_FAMILY_KEYS,
  package: REFERENCE_ENTRY_FAMILY_KEYS, module: REFERENCE_ENTRY_FAMILY_KEYS,
  crate: REFERENCE_ENTRY_FAMILY_KEYS, gem: REFERENCE_ENTRY_FAMILY_KEYS,
  date: DATE_FAMILY_KEYS, published: DATE_FAMILY_KEYS, released: DATE_FAMILY_KEYS,
  number: ID_FAMILY_KEYS, num: ID_FAMILY_KEYS, no: ID_FAMILY_KEYS,
  id: ID_FAMILY_KEYS, identifier: ID_FAMILY_KEYS, code: ID_FAMILY_KEYS,
  author: AUTHOR_FAMILY_KEYS, publisher: AUTHOR_FAMILY_KEYS, maintainer: AUTHOR_FAMILY_KEYS,
  creator: AUTHOR_FAMILY_KEYS, owner: AUTHOR_FAMILY_KEYS,
  synopsis: PROSE_FAMILY_KEYS, excerpt: PROSE_FAMILY_KEYS, overview: PROSE_FAMILY_KEYS,
  summary: PROSE_FAMILY_KEYS, description: PROSE_FAMILY_KEYS, abstract: PROSE_FAMILY_KEYS,
  rationale: RATIONALE_FAMILY_KEYS, citation: RATIONALE_FAMILY_KEYS,
  reason: RATIONALE_FAMILY_KEYS, motivation: RATIONALE_FAMILY_KEYS,
  availability: AVAILABILITY_PRIMARY_KEYS, available: AVAILABILITY_PRIMARY_KEYS,
  stock: AVAILABILITY_PRIMARY_KEYS, inventory: AVAILABILITY_PRIMARY_KEYS
};

const NON_PERSON_KEY_TOKENS: ReadonlySet<string> = new Set(
  "title heading h1 h2 h3 h4 h5 h6 time date desc description summary synopsis excerpt overview abstract rationale citation reason motivation body content url href link src price score count tag tags category status badge version".split(" ")
);
const PERSON_KEY_HINT_TOKENS: ReadonlySet<string> = new Set(
  "author byline writer creator user username publisher owner maintainer reporter editor contributor span".split(" ")
);
const NON_PERSON_NAME_WORDS: ReadonlySet<string> = new Set(
  ("jan january feb february mar march apr april may jun june jul july aug august sep sept september oct october nov november dec december " +
    "mon monday tue tuesday wed wednesday thu thursday fri friday sat saturday sun sunday " +
    "today yesterday tomorrow ago last next past recent latest new old early late daily weekly monthly yearly annual updated published posted released created modified edited submitted announced morning afternoon evening night hour hours minute minutes day days week weeks month months year years " +
    "read more less view all see show hide open close sign login logout join get started learn try buy shop save share reply edit delete remove add create update submit search find filter sort back home menu prev previous continue follow subscribe download install upgrade report abuse flag help support contact about privacy policy terms service services cookie cookies settings account profile dashboard overview summary synopsis introduction getting guide guides docs documentation reference tutorial tutorials manual notes note news story stories article articles post posts comment comments thread threads topic topics category categories section sections chapter part version release stable beta alpha deprecated experimental featured popular trending top best free pro enterprise pricing plans plan status error warning info notice alert breaking exclusive sponsored source license security performance system systems data code api sdk cli app mobile desktop cloud server client network database storage memory module package library framework project projects repository file files folder table list index archive archives feed rss newsletter podcast video audio image photo gallery map event events product products company team careers blog press legal copyright rights reserved official community forum wiki changelog roadmap faq here now watch listen explore discover browse check build run start stop use make work works live online offline public private local global general other related similar recommended suggested pinned saved liked bookmarked archived draft pending active inactive enabled disabled required optional default custom advanced basic simple full quick fast easy how what why when where who which the and for with from into onto over under after before between through during without within against toward towards").split(" ")
);
const PERSON_NAME_RE = /^[A-Z][a-z]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][a-z'-]+){1,2}$/;
const WORD_SPLIT_RE = /\s+/;

const STRONG_AVAILABILITY_VALUE_RE =
  /\b(?:in[\s_-]+stock|out[\s_-]+of[\s_-]+stock|sold[\s_-]+out|limited[\s_-]+stock|low[\s_-]+stock|back[\s_-]?order(?:ed)?|pre[\s_-]?order(?:ed|ing|s)?|currently\s+unavailable|temporarily\s+unavailable|not\s+available|unavailable|usually\s+ships?\s+(?:in|within)|ships?\s+(?:in|within)|only\s+\d+\s+left(?:\s+in\s+stock)?)\b/i;
const CONCISE_AVAILABLE_VALUE_RE =
  /^(?:currently\s+|now\s+|readily\s+|immediately\s+)?available(?:\s+(?:now|today|soon|in\s+store|to\s+order|for\s+(?:delivery|pickup|shipping|order)))?[.!]?$/i;
const CONCISE_NOTIFY_VALUE_RE =
  /^(?:stock\s+)?notify(?:\s+me)?(?:\s+when\s+(?:back\s+in\s+stock|in\s+stock|available))?[.!]?$/i;
const CONCISE_BUY_AVAIL_VALUE_RE =
  /^(?:add\s+to\s+(?:cart|bag|basket)|buy\s+now|order\s+now|shop\s+now)[.!]?$/i;
export const BYLINE_VALUE_RE =
  /^(?:by|author:|created\s+by|written\s+by|posted\s+by)\s+[\p{L}\p{N}@._-]/iu;
const MULTI_SENTENCE_RE = /[.!?]\s+\S/;

const STANDALONE_ABBREV_COUNT_RE =
  /^[~≈]?\s*(?:\d{1,3}(?:,\d{3})*|\d+)(?:(?:\.\d+)\s*[kKmMbBtT]|\s*(?:[kKbBtT]|M))\+?$/;
const STANDALONE_COMMA_COUNT_RE = /^[~≈]?\s*\d{1,3}(?:,\d{3})+\+?$/;
const STANDALONE_PLAIN_INT_COUNT_RE = /^[~≈]?\s*\d+\+?$/;
const STANDALONE_YEAR_RE = /^(?:19\d{2}|20\d{2})$/;

/** Returns whether a trimmed string looks like a 2-4 word Title-Cased personal name. */
function isLikelyPersonName(trimmed: string): boolean {
  if (!PERSON_NAME_RE.test(trimmed)) return false;
  const words = trimmed.split(WORD_SPLIT_RE);
  return words.every((word) => {
    const clean = word.toLowerCase().replace(/\.$/, "");
    return clean.length <= 1 || !NON_PERSON_NAME_WORDS.has(clean);
  });
}

/** Tier-4 person-name fallback for creator fields under opaque utility keys. */
export function resolveByAuthorPersonNameFallback(params: {
  readonly indexed: IndexedRecordEntries;
  readonly primaryTitle: PrimaryTitleMatch | undefined;
  readonly claimedProseKey: string | undefined;
  readonly maxChars: number;
  readonly tokenize: (rawKey: string) => readonly string[];
  readonly isDataAttr: (rawKey: string) => boolean;
  readonly isNonAddrString: (value: JsonValue) => value is string;
  readonly isAllLines: (normalizedKey: string) => boolean;
  readonly isDateText: (trimmed: string) => boolean;
  readonly normalizeText: (text: string) => string;
}): ResolvedRecordField {
  const {
    indexed, primaryTitle, claimedProseKey, maxChars,
    tokenize, isDataAttr, isNonAddrString, isAllLines, isDateText, normalizeText
  } = params;
  let best: { readonly key: string; readonly value: string; readonly score: number } | undefined;
  for (const [key, value] of indexed.presentEntries) {
    if (isDataAttr(key) || !isNonAddrString(value) || isAllLines(normalizeFieldKey(key))) continue;
    if (primaryTitle !== undefined && key === primaryTitle.key) continue;
    if (claimedProseKey !== undefined && key === claimedProseKey) continue;
    const keyTokens = tokenize(key);
    if (keyTokens.some((tok) => NON_PERSON_KEY_TOKENS.has(tok))) continue;
    const trimmed = value.trim();
    if (trimmed.length > maxChars) continue;
    if (primaryTitle !== undefined && normalizeText(trimmed) === primaryTitle.normText) continue;
    const isByline = BYLINE_VALUE_RE.test(trimmed);
    if (isDateText(trimmed) || (!isByline && !isLikelyPersonName(trimmed))) continue;
    const hintBonus = (keyTokens.some((tok) => PERSON_KEY_HINT_TOKENS.has(tok)) ? 10 : 0) + (isByline ? 20 : 0);
    if (best === undefined || hintBonus > best.score) best = { key, value: trimmed, score: hintBonus };
  }
  return best !== undefined ? { found: true, key: best.key, value: best.value } : { found: false };
}

/** Returns whether any equivalent key requests an availability/stock/inventory field. */
export function isAvailabilityRequestedField(
  equivKeys: readonly string[],
  tokenize: (rawKey: string) => readonly string[]
): boolean {
  for (const key of equivKeys) {
    if (AVAILABILITY_FIELD_TOKENS.has(key)) return true;
    const tokens = tokenize(key);
    const last = tokens.at(-1);
    if (last !== undefined && AVAILABILITY_FIELD_TOKENS.has(last)) return true;
    if (tokens.at(-2) === "stock" && last === "status") return true;
  }
  return false;
}

/**
 * Scores how strongly a cell value expresses an inventory/availability status:
 * 3 = explicit stock/backorder/pre-order/shipping/unavailable phrase,
 * 2 = concise standalone "available" label,
 * 1 = concise restock notification prompt ("Notify me"),
 * 0 = not an availability value.
 */
export function scoreAvailabilityValue(value: JsonValue): number {
  if (typeof value !== "string") return 0;
  const trimmed = value.trim();
  if (trimmed.length === 0 || MULTI_SENTENCE_RE.test(trimmed)) return 0;
  if (STRONG_AVAILABILITY_VALUE_RE.test(trimmed)) return 3;
  if (CONCISE_AVAILABLE_VALUE_RE.test(trimmed)) return 2;
  if (CONCISE_NOTIFY_VALUE_RE.test(trimmed)) return 1;
  if (CONCISE_BUY_AVAIL_VALUE_RE.test(trimmed)) return 1;
  return 0;
}

/**
 * Scores a standalone unlabeled count cell value:
 * 3 = abbreviated count ("266.7K", "1.4M"),
 * 2 = comma-grouped count ("1,240"),
 * 1 = plain non-negative integer excluding 4-digit years ("10", "42", 10),
 * 0 = not a standalone count.
 */
export function scoreStandaloneCountValue(value: JsonValue): number {
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < 0) return 0;
    return STANDALONE_YEAR_RE.test(String(value)) ? 0 : 1;
  }
  if (typeof value !== "string") return 0;
  const trimmed = value.trim();
  if (STANDALONE_ABBREV_COUNT_RE.test(trimmed)) return 3;
  if (STANDALONE_COMMA_COUNT_RE.test(trimmed)) return 2;
  if (STANDALONE_PLAIN_INT_COUNT_RE.test(trimmed) && !STANDALONE_YEAR_RE.test(trimmed)) return 1;
  return 0;
}

/** Tier-4 value-shape matcher for availability/stock status cells under opaque or control keys. */
export function resolveByAvailabilityValueFallback(params: {
  readonly indexed: IndexedRecordEntries;
  readonly equivKeys: readonly string[];
  readonly primaryTitle: PrimaryTitleMatch | undefined;
  readonly claimedProseKey: string | undefined;
  readonly excludeKeys?: ReadonlySet<string> | undefined;
  readonly tokenize: (rawKey: string) => readonly string[];
  readonly isDataAttr: (rawKey: string) => boolean;
  readonly isNonAddrString: (value: JsonValue) => value is string;
  readonly isAllLines: (normalizedKey: string) => boolean;
  readonly normalizeText: (text: string) => string;
}): ResolvedRecordField {
  const {
    indexed,
    equivKeys,
    primaryTitle,
    claimedProseKey,
    excludeKeys,
    tokenize,
    isDataAttr,
    isNonAddrString,
    isAllLines,
    normalizeText
  } = params;
  if (!isAvailabilityRequestedField(equivKeys, tokenize)) return { found: false };

  let best:
    | { readonly key: string; readonly value: string; readonly rank: number; readonly length: number }
    | undefined;
  for (const [key, value] of indexed.presentEntries) {
    if (excludeKeys?.has(key)) continue;
    if (isDataAttr(key) || !isNonAddrString(value) || isAllLines(normalizeFieldKey(key))) continue;
    if (primaryTitle !== undefined && key === primaryTitle.key) continue;
    const trimmed = value.trim();
    if (primaryTitle !== undefined && normalizeText(trimmed) === primaryTitle.normText) continue;
    const rank = scoreAvailabilityValue(trimmed);
    if (rank === 0) continue;
    if (rank < 3 && claimedProseKey !== undefined && key === claimedProseKey) continue;
    if (
      best === undefined ||
      rank > best.rank ||
      (rank === best.rank && trimmed.length < best.length)
    ) {
      best = { key, value: trimmed, rank, length: trimmed.length };
    }
  }
  return best !== undefined ? { found: true, key: best.key, value: best.value } : { found: false };
}

type EmbeddedVocabSpec = {
  readonly keys: ReadonlySet<string>;
  readonly patterns: readonly (readonly [RegExp, string])[];
};

const EMBEDDED_VOCAB_SPECS: readonly EmbeddedVocabSpec[] = [
  {
    keys: new Set(["gender"]),
    patterns: [
      [/\bwomen(?:['’]s|s)\b/i, "Women's"],
      [/\bmen(?:['’]s|s)\b/i, "Men's"],
      [/\bunisex\b/i, "Unisex"],
      [/\byouth\b/i, "Youth"],
      [/\b(?:kids['’]?|kid['’]s)\b/i, "Kids"]
    ]
  },
  {
    keys: new Set(["condition"]),
    patterns: [
      [/\bopen[\s-]+box\b/i, "Open Box"],
      [/\bpre[\s-]+owned\b/i, "Pre-Owned"],
      [/\brefurbished\b/i, "Refurbished"],
      [/\bused(?!\s+(?:to|for|by|with|in|as)\b)/i, "Used"],
      [/\bnew\b/i, "New"]
    ]
  },
  {
    keys: new Set(["work_mode", "work_type", "location_type", "workplace_type", "remote"]),
    patterns: [
      [/\bon[\s-]*site\b/i, "On-site"],
      [/\bhybrid\b/i, "Hybrid"],
      [/\bremote\b/i, "Remote"]
    ]
  }
];

const PRIMARY_DESCRIPTOR_KEYS: ReadonlySet<string> = new Set([
  "title", "name", "heading", "label", "subtitle", "sub_title"
]);
const SECONDARY_DESCRIPTOR_KEYS: ReadonlySet<string> = new Set([
  "summary", "description", "excerpt", "overview", "synopsis"
]);
const EMBEDDED_ADDRESS_RE = /^(?:https?:\/\/|\/|javascript:|mailto:|#)/i;
const EMBEDDED_DATA_ATTR_RE = /^data[-_][a-z0-9]/i;

function findEmbeddedVocabSpec(equivKeys: readonly string[]): EmbeddedVocabSpec | undefined {
  for (const rawKey of equivKeys) {
    const key = normalizeFieldKey(rawKey);
    if (key.length === 0) continue;
    const parts = key.split("_");
    const last = parts[parts.length - 1] ?? "";
    const lastTwo = parts.length >= 2 ? `${parts[parts.length - 2]}_${last}` : "";
    for (const spec of EMBEDDED_VOCAB_SPECS) {
      if (spec.keys.has(key) || spec.keys.has(last) || (lastTwo.length > 0 && spec.keys.has(lastTwo))) {
        return spec;
      }
    }
  }
  return undefined;
}

function matchVocabToken(value: JsonValue | undefined, spec: EmbeddedVocabSpec): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || EMBEDDED_ADDRESS_RE.test(trimmed)) return undefined;
  for (const [pattern, canonical] of spec.patterns) {
    if (pattern.test(trimmed)) return canonical;
  }
  return undefined;
}

function scanDescriptorSet(
  record: JsonObject,
  keySet: ReadonlySet<string>,
  spec: EmbeddedVocabSpec,
  resolvedFields?: ReadonlyMap<string, ResolvedRecordField>
): ResolvedRecordField {
  if (resolvedFields !== undefined) {
    for (const [field, entry] of resolvedFields) {
      if (!entry.found || !keySet.has(normalizeFieldKey(field))) continue;
      const matched = matchVocabToken(entry.value, spec);
      if (matched !== undefined) {
        return entry.key !== undefined ? { found: true, key: entry.key, value: matched } : { found: true, value: matched };
      }
    }
  }
  for (const [rawKey, value] of Object.entries(record)) {
    if (EMBEDDED_DATA_ATTR_RE.test(rawKey.trim()) || !keySet.has(normalizeFieldKey(rawKey))) continue;
    const matched = matchVocabToken(value, spec);
    if (matched !== undefined) return { found: true, key: rawKey, value: matched };
  }
  return { found: false };
}

/**
 * Deterministically extracts canonical controlled-vocabulary tokens (`gender`, `condition`,
 * `work_mode`/`location_type`) from a row's resolved title/name/subtitle/summary columns when
 * no dedicated source column is present. Strictly fail-closed: returns `{ found: false }`
 * when no controlled-vocabulary token matches.
 */
export function resolveEmbeddedControlledVocabField(params: {
  readonly record: JsonObject;
  readonly equivKeys: readonly string[];
  readonly resolvedFields?: ReadonlyMap<string, ResolvedRecordField> | undefined;
  readonly resolveTitle?: (() => ResolvedRecordField) | undefined;
}): ResolvedRecordField {
  const spec = findEmbeddedVocabSpec(params.equivKeys);
  if (spec === undefined) {
    return resolveEmbeddedRecordProseField({
      record: params.record,
      equivKeys: params.equivKeys,
      resolveTitle: params.resolveTitle
    });
  }
  const primaryHit = scanDescriptorSet(params.record, PRIMARY_DESCRIPTOR_KEYS, spec, params.resolvedFields);
  if (primaryHit.found) return primaryHit;
  const secondaryHit = scanDescriptorSet(params.record, SECONDARY_DESCRIPTOR_KEYS, spec, params.resolvedFields);
  if (secondaryHit.found) return secondaryHit;
  if (params.resolveTitle !== undefined) {
    const titleField = params.resolveTitle();
    if (titleField.found) {
      const matched = matchVocabToken(titleField.value, spec);
      if (matched !== undefined) {
        return titleField.key !== undefined
          ? { found: true, key: titleField.key, value: matched }
          : { found: true, value: matched };
      }
    }
  }
  return { found: false };
}

/**
 * Fills unresolved controlled-vocabulary fields across a multi-field row resolution map
 * without copying the map when no unresolved controlled-vocabulary field matches.
 */
export function withEmbeddedControlledVocabFallbacks(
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
  for (const field of fields) {
    if (base.get(field)?.found === true) continue;
    const hit = resolveEmbeddedControlledVocabField({
      record,
      equivKeys: getEquivKeys(field),
      resolvedFields: out ?? base,
      resolveTitle: lazyTitle
    });
    if (!hit.found) continue;
    out ??= new Map(base);
    out.set(field, hit);
  }
  return withEmbeddedRecordProseFallbacks(record, fields, out ?? base, getEquivKeys, lazyTitle);
}
