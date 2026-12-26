import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { analyzeText, extractTypedValues } from "../grounding/index.ts";
import { compareCodeUnits } from "../knowledge-base/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import { normalizeFieldKey } from "./constraints.ts";
import { isAddressLikeValue, tokenizeFieldKey } from "./field-match-fallbacks.ts";

/** One flattened item record extracted by a `for_each` source goal. */
export type ForEachSourceItem = {
  readonly itemId: string;
  readonly record: JsonObject;
  readonly label?: string;
  readonly ref?: string;
  readonly address?: string;
  readonly tokens: ReadonlySet<string>;
};

/** Minimal structural shape required to score a candidate against a `for_each` item. */
export type ForEachCandidateLike = {
  readonly action: {
    readonly targetNodeId?: string;
  };
};

const EXPLICIT_ID_KEYS = [
  "id",
  "itemId",
  "identifier",
  "nodeId",
  "key",
  "code"
] as const;

const SKU_ID_KEYS = [
  "sku", "skuId", "sku_id", "data-sku-id", "data_sku_id", "data-sku", "data_sku",
  "variantId", "variant_id", "productId", "product_id", "item_id", "node_id",
  "data-id", "data_id", "data-item-id", "data_item_id", "data-product-id", "data_product_id",
  "data-variant-id", "data_variant_id", "data-code", "data_code",
  "modelNumber", "model_number", "partNumber", "part_number", "model", "mpn", "gtin", "upc", "ean", "asin"
] as const;

const SKU_NORM_KEYS = new Set<string>(["sku", "sku_id", "skuid", "data_sku", "data_sku_id"]);
const PRIMARY_ID_NORM_KEYS = new Set<string>([
  "id", "item_id", "identifier", "node_id", "key", "code", "data_id", "data_item_id", "data_code"
]);
const SECONDARY_ID_NORM_KEYS = new Set<string>([
  "variant_id", "product_id", "record_id", "entry_id", "entity_id",
  "data_product_id", "data_variant_id", "model", "model_number", "part_number",
  "mpn", "gtin", "upc", "ean", "asin"
]);
const SKU_SUFFIX_TOKENS = new Set<string>(["sku", "skuid", "mpn", "gtin", "upc", "ean", "asin", "identifier"]);
const ID_PAIR_SUFFIXES = new Set<string>([
  "sku_id", "item_id", "variant_id", "product_id", "record_id", "entry_id", "entity_id",
  "node_id", "model_number", "part_number", "model_id", "part_id", "product_code", "item_code", "sku_code"
]);
const NON_ROW_ID_PREFIX_TOKENS = new Set<string>([
  "query", "session", "tracking", "correlation", "trace", "request", "campaign",
  "parent", "group", "category", "section", "batch", "page", "list", "grid",
  "container", "card", "site", "store", "org", "tenant", "user", "author", "account", "channel", "thread"
]);
const LABEL_DISCRIMINATOR_KEY = "__label__";
const MISSING_DISCRIMINATOR = "\u0000missing";

const DIRECT_LABEL_KEYS = [
  "label",
  "title",
  "name",
  "term",
  "heading"
] as const;

const DIRECT_REF_KEYS = [
  "ref",
  "nodeId",
  "node_id",
  "targetRef",
  "target_ref",
  "term_ref",
  "termRef",
  "heading_ref",
  "headingRef",
  "link_ref",
  "linkRef",
  "item_ref",
  "itemRef"
] as const;

const DIRECT_ADDRESS_KEYS = [
  "address",
  "term_url",
  "termUrl",
  "term_href",
  "termHref",
  "term_address",
  "termAddress",
  "heading_url",
  "headingUrl",
  "heading_href",
  "headingHref",
  "url",
  "href",
  "link",
  "link_url",
  "linkUrl",
  "item_url",
  "itemUrl"
] as const;

/** Optional source-goal constraints used to filter non-row probe payloads out of `for_each` source items. */
export type ExtractForEachSourceItemsOptions = {
  readonly requiredFields?: readonly string[] | undefined;
};

const HEADING_KEY_RE = /^h[1-6](?:_|$)/i;
const REF_ONLY_SUFFIX_RE = /(?:_ref|Ref)$/;
const REF_OR_ID_SUFFIX_RE = /(?:_ref|_id|Ref|Id)$/;
const ADDRESS_KEY_SUFFIX_RE = /(?:_url|_href|_address|_link|Url|Href|Address|Link)$/;
const MEDIA_KEY_RE = /(?:^|[_-])(?:thumbnail|thumb|img|image|icon|logo|avatar|photo|picture|graphic|media|banner)(?:[_-]|$)/i;
const RANK_OR_INDEX_KEY_RE = /^(?:rank|ranking|index|idx|pos|position|no|num|number|row|row_num|row_index|seq|order|sr|sn)$/i;
const HEADING_REF_KEY_RE = /^h[1-6](?:_.*)?_ref$/i;
const HEADING_ADDRESS_KEY_RE = /^h[1-6](?:_.*)?_(?:url|href|address|link)$/i;
const ANY_ADDRESS_SUFFIX_RE = /(?:_url|_href|_address)$/;
const LINK_SUFFIXES = ["_url", "_href", "_ref", "_address", "_link", "Url", "Href", "Ref", "Address", "Link"] as const;
const ADDRESS_SUFFIXES = ["_url", "_href", "_address", "_link", "Url", "Href", "Address", "Link"] as const;
const REF_SUFFIXES = ["_ref", "Ref"] as const;

const GENERIC_PLACEHOLDER_LABELS = new Set<string>([
  "link", "image", "img", "thumbnail", "thumb", "icon", "photo",
  "picture", "graphic", "logo", "avatar", "spacer", "placeholder"
]);

const HEADING_KEY_TOKENS = new Set<string>([
  "heading", "headline", "title", "name", "label", "term"
]);

const NON_LABEL_META_KEYS = new Set<string>([
  ...EXPLICIT_ID_KEYS.map((key) => key.toLowerCase()),
  "url", "href", "link", "address", "uri", "src", "source", "permalink",
  "all_lines", "date", "time", "timestamp", "created_at", "updated_at",
  "published_at", "modified_at", "year", "rank", "ranking", "index", "idx",
  "count", "total", "events", "percent", "percentage", "share", "ratio", "score"
]);

const RANK_VALUE_RE = /^(?:#\s*\d+|\d+\s*[.)]|no\.?\s*\d+)$/i;
const PERCENT_VALUE_RE = /^[+-]?\d+(?:,\d{3})*(?:\.\d+)?\s*%$/;
const PLAIN_NUMBER_VALUE_RE = /^[~≈$€£¥+-]?\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s*[kKmMbBtT])?\+?$/;
const HAS_LETTER_RE = /\p{L}/u;
const STANDALONE_YEAR_RE = /^(?:19\d{2}|20\d{2})$/;
const PURE_MONTH_DATE_RE =
  /^(?:\d{1,2}(?:st|nd|rd|th)?(?:\s+of)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?(?:\s*,?\s*\d{4})?|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(?:\d{1,2}(?:st|nd|rd|th)?(?:\s*,?\s*\d{4})?|\d{4}))$/i;

const NODE_ID_ATTRS = ["id", "itemId", "identifier", "key", "code", "ref"] as const;
const NODE_ADDRESS_ATTRS = ["address", "url", "href", "targetUrl", "link"] as const;
const NODE_LABEL_ATTRS = ["label", "title", "name", "heading", "text", "term"] as const;

type ExtractedLabelResult = {
  readonly label?: string;
  readonly key?: string;
};

function isJsonRecord(value: JsonValue): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readTrimmedString(record: JsonObject, key: string): string | undefined {
  const value = record[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readIdScalar(record: JsonObject, key: string): string | undefined {
  const value = record[key];
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

function isPureDateValue(trimmed: string): boolean {
  if (STANDALONE_YEAR_RE.test(trimmed)) return true;
  const extracted = extractTypedValues(trimmed);
  if (
    extracted.dates.some((entry) => entry.raw.trim() === trimmed) ||
    extracted.dateTimes.some((entry) => entry.raw.trim() === trimmed) ||
    extracted.relativeTimes.some((entry) => entry.raw.trim() === trimmed)
  ) {
    return true;
  }
  return PURE_MONTH_DATE_RE.test(trimmed.replace(/[.,]+$/, ""));
}

function isCleanCandidateLabel(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  if (!HAS_LETTER_RE.test(trimmed)) return false;
  if (isAddressLikeValue(trimmed)) return false;
  if (GENERIC_PLACEHOLDER_LABELS.has(trimmed.toLowerCase())) return false;
  if (RANK_VALUE_RE.test(trimmed)) return false;
  if (PERCENT_VALUE_RE.test(trimmed)) return false;
  if (PLAIN_NUMBER_VALUE_RE.test(trimmed)) return false;
  if (isPureDateValue(trimmed)) return false;
  return true;
}

function isNonLabelAddressOrRefKey(
  key: string,
  value: JsonValue | undefined,
  skipId: boolean
): boolean {
  if ((skipId ? REF_OR_ID_SUFFIX_RE : REF_ONLY_SUFFIX_RE).test(key)) return true;
  if (!ADDRESS_KEY_SUFFIX_RE.test(key)) return false;
  return value === undefined || isAddressLikeValue(value);
}

function isEligibleFallbackKey(
  key: string,
  value?: JsonValue,
  checkAddressValue = false
): boolean {
  if (REF_OR_ID_SUFFIX_RE.test(key)) return false;
  if (checkAddressValue && ADDRESS_KEY_SUFFIX_RE.test(key) && (value === undefined || isAddressLikeValue(value))) {
    return false;
  }
  if (MEDIA_KEY_RE.test(key)) return false;
  const lower = key.toLowerCase();
  if (NON_LABEL_META_KEYS.has(lower)) return false;
  if (lower.endsWith("_all_lines") || lower === "all_lines") return false;
  if (RANK_OR_INDEX_KEY_RE.test(key)) return false;
  return true;
}

function hasPairedLinkKey(record: JsonObject, key: string): boolean {
  for (const suffix of LINK_SUFFIXES) {
    const value = readTrimmedString(record, `${key}${suffix}`);
    if (value === undefined) continue;
    if (REF_ONLY_SUFFIX_RE.test(suffix) || isAddressLikeValue(value)) return true;
  }
  return false;
}

function readTrimmedAddress(record: JsonObject, key: string): string | undefined {
  const value = readTrimmedString(record, key);
  return value !== undefined && isAddressLikeValue(value) ? value : undefined;
}

function hasAnyPresentField(record: JsonObject): boolean {
  for (const value of Object.values(record)) {
    if (value === undefined || value === null) continue;
    if (typeof value === "string") {
      if (value.trim().length > 0) return true;
      continue;
    }
    return true;
  }
  return false;
}

function isScalarProbeRecord(record: JsonObject): boolean {
  const keys = Object.keys(record);
  if (keys.length !== 1 || keys[0] !== "value") return false;
  const value = record.value;
  return value === null || typeof value !== "object";
}

function readCleanLabel(record: JsonObject, key: string): string | undefined {
  const value = readTrimmedString(record, key);
  return value !== undefined && isCleanCandidateLabel(value) ? value : undefined;
}

function collectCleanFallbackKeys(records: readonly JsonObject[]): readonly string[] {
  const seenKeys = new Set<string>();
  const keyOrder: string[] = [];
  for (const record of records) {
    for (const key of Object.keys(record)) {
      if (seenKeys.has(key) || !isEligibleFallbackKey(key)) continue;
      seenKeys.add(key);
      keyOrder.push(key);
    }
  }
  const cleanKeys: string[] = [];
  for (const key of keyOrder) {
    let sawNonEmptyString = false;
    let allClean = true;
    for (const record of records) {
      const raw = record[key];
      if (raw === undefined || raw === null) continue;
      if (typeof raw !== "string") {
        allClean = false;
        break;
      }
      const trimmed = raw.trim();
      if (trimmed.length === 0) continue;
      sawNonEmptyString = true;
      if (!isCleanCandidateLabel(trimmed)) {
        allClean = false;
        break;
      }
    }
    if (sawNonEmptyString && allClean) cleanKeys.push(key);
  }
  return cleanKeys;
}

function extractSourceItemLabel(
  record: JsonObject,
  cleanFallbackKeys: readonly string[]
): ExtractedLabelResult {
  for (const key of DIRECT_LABEL_KEYS) {
    const value = readCleanLabel(record, key);
    if (value !== undefined) return { label: value, key };
  }

  const recordKeys = Object.keys(record);
  const headingKeys = recordKeys.filter(
    (key) => HEADING_KEY_RE.test(key) && !isNonLabelAddressOrRefKey(key, record[key], false) && !MEDIA_KEY_RE.test(key)
  );
  for (const key of headingKeys) {
    if (!hasPairedLinkKey(record, key)) continue;
    const value = readCleanLabel(record, key);
    if (value !== undefined) return { label: value, key };
  }
  for (const key of headingKeys) {
    const value = readCleanLabel(record, key);
    if (value !== undefined) return { label: value, key };
  }

  const semanticHeadingKeys = recordKeys.filter((key) => {
    if (isNonLabelAddressOrRefKey(key, record[key], true) || MEDIA_KEY_RE.test(key) || RANK_OR_INDEX_KEY_RE.test(key)) {
      return false;
    }
    return tokenizeFieldKey(key).some((token) => HEADING_KEY_TOKENS.has(token));
  });
  for (const key of semanticHeadingKeys) {
    if (!hasPairedLinkKey(record, key)) continue;
    const value = readCleanLabel(record, key);
    if (value !== undefined) return { label: value, key };
  }
  for (const key of semanticHeadingKeys) {
    const value = readCleanLabel(record, key);
    if (value !== undefined) return { label: value, key };
  }

  for (const key of recordKeys) {
    if (!isEligibleFallbackKey(key, record[key], true) || !hasPairedLinkKey(record, key)) continue;
    const value = readCleanLabel(record, key);
    if (value !== undefined) return { label: value, key };
  }

  const cleanText = readCleanLabel(record, "text");
  if (cleanText !== undefined) return { label: cleanText, key: "text" };

  for (const key of cleanFallbackKeys) {
    const value = readCleanLabel(record, key);
    if (value !== undefined) return { label: value, key };
  }

  return {};
}

function extractSourceItemRef(
  record: JsonObject,
  preferredKey: string | undefined
): string | undefined {
  if (preferredKey !== undefined) {
    for (const suffix of REF_SUFFIXES) {
      const value = readTrimmedString(record, `${preferredKey}${suffix}`);
      if (value !== undefined) return value;
    }
  }
  for (const key of DIRECT_REF_KEYS) {
    const value = readTrimmedString(record, key);
    if (value !== undefined) return value;
  }
  for (const key of Object.keys(record)) {
    if (!HEADING_REF_KEY_RE.test(key)) continue;
    const value = readTrimmedString(record, key);
    if (value !== undefined) return value;
  }
  return undefined;
}

function extractSourceItemAddress(
  record: JsonObject,
  preferredKey: string | undefined
): string | undefined {
  if (preferredKey !== undefined) {
    for (const suffix of ADDRESS_SUFFIXES) {
      const value = readTrimmedAddress(record, `${preferredKey}${suffix}`);
      if (value !== undefined) return value;
    }
  }
  for (const key of DIRECT_ADDRESS_KEYS) {
    const value = readTrimmedAddress(record, key);
    if (value !== undefined) return value;
  }
  const keys = Object.keys(record);
  for (const key of keys) {
    if (!HEADING_ADDRESS_KEY_RE.test(key)) continue;
    const value = readTrimmedAddress(record, key);
    if (value !== undefined) return value;
  }
  for (const key of keys) {
    if (!ANY_ADDRESS_SUFFIX_RE.test(key) || MEDIA_KEY_RE.test(key)) continue;
    const value = readTrimmedAddress(record, key);
    if (value !== undefined) return value;
  }
  for (const key of keys) {
    if (!ANY_ADDRESS_SUFFIX_RE.test(key)) continue;
    const value = readTrimmedAddress(record, key);
    if (value !== undefined) return value;
  }
  return undefined;
}

function classifyDiscriminatorKey(rawKey: string): { readonly norm: string; readonly rank: number } | undefined {
  const norm = normalizeFieldKey(rawKey);
  if (norm.length === 0) return undefined;
  if (SKU_NORM_KEYS.has(norm)) return { norm, rank: 0 };
  if (PRIMARY_ID_NORM_KEYS.has(norm)) return { norm, rank: 1 };
  if (SECONDARY_ID_NORM_KEYS.has(norm)) return { norm, rank: 2 };
  const tokens = norm.split("_").filter((token) => token.length > 0);
  const last = tokens[tokens.length - 1];
  const prev = tokens[tokens.length - 2];
  const pair = prev !== undefined && last !== undefined ? `${prev}_${last}` : "";
  if (last !== undefined && SKU_SUFFIX_TOKENS.has(last)) return { norm, rank: last === "identifier" ? 1.5 : 0.5 };
  if (pair === "sku_id") return { norm, rank: 0.5 };
  if (ID_PAIR_SUFFIXES.has(pair)) return { norm, rank: 2.5 };
  if (last === "model") return { norm, rank: 2.5 };
  if (last === "id" && (prev === undefined || !NON_ROW_ID_PREFIX_TOKENS.has(prev))) return { norm, rank: 2.5 };
  return undefined;
}

function collectRowDiscriminators(
  record: JsonObject,
  label: string | undefined
): ReadonlyMap<string, { readonly value: string; readonly rank: number }> {
  const out = new Map<string, { readonly value: string; readonly rank: number }>();
  for (const key of Object.keys(record)) {
    const classified = classifyDiscriminatorKey(key);
    if (classified === undefined) continue;
    const value = readIdScalar(record, key);
    if (value === undefined || isAddressLikeValue(value)) continue;
    const existing = out.get(classified.norm);
    if (existing === undefined || classified.rank < existing.rank) {
      out.set(classified.norm, { value, rank: classified.rank });
    }
  }
  if (label !== undefined) {
    out.set(LABEL_DISCRIMINATOR_KEY, { value: label, rank: 3 });
  }
  return out;
}

function deriveSourceItemId(
  record: JsonObject,
  ref: string | undefined,
  label: string | undefined,
  address: string | undefined,
  discriminators: ReadonlyMap<string, { readonly value: string; readonly rank: number }>
): string {
  for (const key of EXPLICIT_ID_KEYS) {
    const value = readIdScalar(record, key);
    if (value !== undefined) return value;
  }
  for (const key of SKU_ID_KEYS) {
    const value = readIdScalar(record, key);
    if (value !== undefined && !isAddressLikeValue(value)) return value;
  }
  let bestSku: { readonly key: string; readonly value: string; readonly rank: number } | undefined;
  for (const [key, entry] of discriminators) {
    if (key === LABEL_DISCRIMINATOR_KEY || entry.rank >= 3) continue;
    if (
      bestSku === undefined ||
      entry.rank < bestSku.rank ||
      (entry.rank === bestSku.rank && compareCodeUnits(key, bestSku.key) < 0)
    ) {
      bestSku = { key, value: entry.value, rank: entry.rank };
    }
  }
  if (bestSku !== undefined) return bestSku.value;
  if (ref !== undefined) return ref;
  if (label !== undefined) return label;
  if (address !== undefined) return address;
  return JSON.stringify(record);
}

type PreparedSourceItem = {
  readonly index: number;
  readonly record: JsonObject;
  readonly label?: string;
  readonly ref?: string;
  readonly address?: string;
  readonly baseItemId: string;
  readonly discriminators: ReadonlyMap<string, { readonly value: string; readonly rank: number }>;
};

function resolveGroupItemIds(
  baseItemId: string,
  entries: readonly PreparedSourceItem[],
  allBaseIds: ReadonlySet<string>
): readonly { readonly entry: PreparedSourceItem; readonly itemId: string }[] {
  if (entries.length === 1) return [{ entry: entries[0]!, itemId: baseItemId }];
  const resolved: { readonly entry: PreparedSourceItem; readonly parts: readonly string[] }[] = [];
  const refine = (
    subGroup: readonly PreparedSourceItem[],
    usedKeys: ReadonlySet<string>,
    chosenParts: readonly string[]
  ): void => {
    if (subGroup.length === 0) return;
    const keyStats = new Map<string, { readonly values: Set<string>; rank: number }>();
    for (const entry of subGroup) {
      for (const [key, disc] of entry.discriminators) {
        if (usedKeys.has(key)) continue;
        let stats = keyStats.get(key);
        if (stats === undefined) {
          stats = { values: new Set<string>(), rank: disc.rank };
          keyStats.set(key, stats);
        } else if (disc.rank < stats.rank) {
          stats.rank = disc.rank;
        }
        stats.values.add(disc.value);
      }
    }
    let bestKey: string | undefined;
    let bestDistinct = 1;
    let bestRank = Number.POSITIVE_INFINITY;
    for (const [key, stats] of keyStats) {
      const count = stats.values.size;
      if (count < 2) continue;
      if (
        bestKey === undefined ||
        count > bestDistinct ||
        (count === bestDistinct && (stats.rank < bestRank || (stats.rank === bestRank && compareCodeUnits(key, bestKey) < 0)))
      ) {
        bestKey = key;
        bestDistinct = count;
        bestRank = stats.rank;
      }
    }
    if (bestKey === undefined) {
      resolved.push({ entry: subGroup[0]!, parts: chosenParts });
      return;
    }
    const nextUsed = new Set(usedKeys);
    nextUsed.add(bestKey);
    const partitions = new Map<string, PreparedSourceItem[]>();
    for (const entry of subGroup) {
      const bucketKey = entry.discriminators.get(bestKey)?.value ?? MISSING_DISCRIMINATOR;
      let bucket = partitions.get(bucketKey);
      if (bucket === undefined) {
        bucket = [];
        partitions.set(bucketKey, bucket);
      }
      bucket.push(entry);
    }
    for (const [bucketKey, bucket] of partitions) {
      refine(bucket, nextUsed, bucketKey === MISSING_DISCRIMINATOR ? chosenParts : [...chosenParts, bucketKey]);
    }
  };
  refine(entries, new Set<string>(), []);
  const canUseBare = resolved.every(
    (entry) =>
      entry.parts.length === 1 &&
      entry.parts[0] !== undefined &&
      entry.parts[0] !== baseItemId &&
      !allBaseIds.has(entry.parts[0])
  );
  return resolved.map(({ entry, parts }) => ({
    entry,
    itemId:
      parts.length === 0
        ? baseItemId
        : canUseBare
          ? parts[0]!
          : `${baseItemId}::${parts.join("::")}`
  }));
}

/** Extracts deduplicated source items from `for_each` source payloads preserving first-seen order. */
export function extractForEachSourceItems(
  payloads: readonly JsonValue[] | undefined,
  options?: ExtractForEachSourceItemsOptions
): readonly ForEachSourceItem[] {
  if (payloads === undefined || payloads.length === 0) return [];
  const taggedRecords: { readonly record: JsonObject; readonly fromBatch: boolean }[] = [];
  let hasBatchRecords = false;
  for (const payload of payloads) {
    if (Array.isArray(payload)) {
      for (const entry of payload) {
        if (isJsonRecord(entry) && hasAnyPresentField(entry)) {
          taggedRecords.push({ record: entry, fromBatch: true });
          hasBatchRecords = true;
        }
      }
      continue;
    }
    if (!isJsonRecord(payload)) continue;
    if (Array.isArray(payload.rows)) {
      for (const row of payload.rows) {
        if (isJsonRecord(row) && hasAnyPresentField(row)) {
          taggedRecords.push({ record: row, fromBatch: true });
          hasBatchRecords = true;
        }
      }
    } else if (hasAnyPresentField(payload)) {
      taggedRecords.push({ record: payload, fromBatch: false });
    }
  }
  const requiredFields = options?.requiredFields;
  const excludeScalarProbe =
    requiredFields !== undefined &&
    requiredFields.length > 0 &&
    !requiredFields.some((field) => field.trim().toLowerCase() === "value");
  const rawRecords: JsonObject[] = [];
  for (const { record, fromBatch } of taggedRecords) {
    if (!fromBatch && isScalarProbeRecord(record) && (hasBatchRecords || excludeScalarProbe)) {
      continue;
    }
    rawRecords.push(record);
  }

  const cleanFallbackKeys = collectCleanFallbackKeys(rawRecords);
  const prepared: PreparedSourceItem[] = [];
  const groups = new Map<string, PreparedSourceItem[]>();
  const allBaseIds = new Set<string>();

  for (let index = 0; index < rawRecords.length; index += 1) {
    const record = rawRecords[index]!;
    const { label, key: labelKey } = extractSourceItemLabel(record, cleanFallbackKeys);
    const ref = extractSourceItemRef(record, labelKey);
    const address = extractSourceItemAddress(record, labelKey);
    const discriminators = collectRowDiscriminators(record, label);
    const baseItemId = deriveSourceItemId(record, ref, label, address, discriminators);
    const entry: PreparedSourceItem = {
      index,
      record,
      ...(label !== undefined ? { label } : {}),
      ...(ref !== undefined ? { ref } : {}),
      ...(address !== undefined ? { address } : {}),
      baseItemId,
      discriminators
    };
    prepared.push(entry);
    allBaseIds.add(baseItemId);
    let group = groups.get(baseItemId);
    if (group === undefined) {
      group = [];
      groups.set(baseItemId, group);
    }
    group.push(entry);
  }

  const resolvedIdByIndex = new Map<number, string>();
  for (const [baseItemId, group] of groups) {
    for (const { entry, itemId } of resolveGroupItemIds(baseItemId, group, allBaseIds)) {
      resolvedIdByIndex.set(entry.index, itemId);
    }
  }

  const items: ForEachSourceItem[] = [];
  const seenIds = new Set<string>();
  for (const entry of prepared) {
    const itemId = resolvedIdByIndex.get(entry.index);
    if (itemId === undefined || seenIds.has(itemId)) continue;
    seenIds.add(itemId);

    const tokens = new Set<string>();
    const tokenSources = [entry.label, itemId !== entry.address ? itemId : undefined];
    for (const raw of tokenSources) {
      if (raw === undefined || raw.length === 0) continue;
      const analyzed = analyzeText(raw);
      for (const tok of [...analyzed.tokens, ...analyzed.lemmas]) {
        if (tok.length > 0) tokens.add(tok);
      }
    }
    items.push({
      itemId,
      record: entry.record,
      ...(entry.label !== undefined ? { label: entry.label } : {}),
      ...(entry.ref !== undefined ? { ref: entry.ref } : {}),
      ...(entry.address !== undefined ? { address: entry.address } : {}),
      tokens
    });
  }

  return items;
}

/** Scores how strongly a candidate targets a specific `for_each` source item (0 = no match). */
export function scoreCandidateForForEachItem(
  candidate: ForEachCandidateLike,
  item: ForEachSourceItem,
  workingMemory: WorkingMemoryState
): number {
  const targetId = candidate.action.targetNodeId;
  if (targetId === undefined) return 0;
  if (targetId === item.itemId || (item.ref !== undefined && targetId === item.ref)) return 100;
  const resolvedRef = workingMemory.resolveRef(targetId);
  if (
    resolvedRef !== undefined &&
    (resolvedRef === item.itemId || (item.ref !== undefined && resolvedRef === item.ref))
  ) {
    return 100;
  }

  const node = workingMemory.nodes.get(targetId);
  if (node === undefined) return 0;

  const inspectIds = [node.nodeId];
  if (node.parentId !== undefined) inspectIds.push(node.parentId);

  let best = 0;
  for (const currentId of inspectIds) {
    const current = workingMemory.nodes.get(currentId);
    if (current === undefined) continue;
    if (item.address !== undefined) {
      for (const key of NODE_ADDRESS_ATTRS) {
        const value = current.attributes[key];
        if (typeof value === "string" && value.trim() === item.address) return 95;
      }
    }
    for (const key of NODE_ID_ATTRS) {
      const value = current.attributes[key];
      if (typeof value !== "string") continue;
      const trimmed = value.trim();
      if (trimmed === item.itemId || (item.ref !== undefined && trimmed === item.ref)) return 90;
    }
    for (const key of NODE_LABEL_ATTRS) {
      const value = current.attributes[key];
      if (typeof value !== "string" || value.trim().length === 0) continue;
      if (item.label !== undefined && value.trim().toLowerCase() === item.label.trim().toLowerCase()) {
        best = Math.max(best, 80);
        continue;
      }
      const analyzed = analyzeText(value);
      let overlap = 0;
      for (const tok of analyzed.tokens) {
        if (item.tokens.has(tok)) overlap += 1;
      }
      if (overlap > 0) best = Math.max(best, overlap * 10);
    }
  }
  return best;
}
