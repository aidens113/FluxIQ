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
  "url",
  "href",
  "link",
  "src",
  "uri",
  "address",
  "resource_ref",
  "source",
  "permalink"
]);
const NON_LABELED_METRIC_FIELDS: ReadonlySet<string> = new Set([
  "title",
  "name",
  "heading",
  "label",
  "description",
  "summary",
  "abstract",
  "body",
  "content",
  "text",
  "author",
  "by",
  "user",
  "username",
  "owner",
  "url",
  "href",
  "link",
  "src",
  "uri",
  "address",
  "resource_ref",
  "source",
  "permalink",
  "id",
  "identifier",
  "slug",
  "status",
  "category",
  "type",
  "kind",
  "role",
  "tag",
  "tags",
  "version"
]);

const TRAILING_PAREN_RE = /\s*\([^)]*\)\s*$/;
const HTTP_ADDRESS_RE = /^https?:\/\/[^\s]+$/i;
const ACTION_ADDRESS_RE =
  /^(?:javascript:|mailto:|#)|^https?:\/\/[^/?#]+(?:\/(?:vote|upvote|downvote|hide|flag|report|login|logout|signin|signout|signup|register|reply|share|subscribe|unsubscribe|follow|unfollow|like|dislike|delete|remove|edit)(?:[/?#]|$)|[^#]*[?&](?:action|do|vote|hide|flag)=)/i;
const SHORT_NOISE_TOKEN_RE = /^(?:[a-z]|\d+)$/;
const LEADING_FORMATTED_NUMBER_RE =
  /^\s*[~≈]?\s*([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)([kKmMbBtT])?(?:\+|\b)/;
const LABELED_SEP_NUMBER_RE =
  /[:=#]\s*[~≈]?\s*([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)([kKmMbBtT])?(?:\+|\b)/;
const FORMATTED_NUM_SOURCE = "(\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)([kKmMbBtT])?\\+?";
const NUMERIC_OPERATORS: ReadonlySet<GoalConstraintOperator> = new Set([
  "lt",
  "lte",
  "gt",
  "gte",
  "eq",
  "neq"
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
  if (keyEndsWithAddress && !requestedIsAddress) return -1;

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

  if (bestScore < 0) return -1;

  if (requestedIsAddress) {
    if (isNonActionAddress(value)) bestScore += 60;
    else if (isActionAddress(value)) bestScore -= 100;
  } else if (typeof value === "string" && HTTP_ADDRESS_RE.test(value.trim())) {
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
  if (trimmed.length === 0 || HTTP_ADDRESS_RE.test(trimmed)) return undefined;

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
    if (hasAddressSuffix(tokenizeFieldKey(key))) continue;
    const matched = matchValueLabelInText(value, targetSingleLemmas, multiTokenTargets);
    if (matched !== undefined) {
      return { found: true, key, value: matched };
    }
  }
  return { found: false };
}

/**
 * Resolves a field value on a record using a deterministic 4-tier domain-neutral matcher:
 * 1. Exact record key match.
 * 2. Normalized identifier match (snake_case, parenthetical-stripped, and compact alphanumeric across aliases).
 * 3. Tokenized raw-key match preferring suffix/trailing matches, guarded against address-suffix false positives.
 * 4. Value-label fallback (`<number> <label>`) and non-action address fallback for link/address fields.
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

  const presentEntries: Array<readonly [string, JsonValue]> = [];
  const normalizedEntries = new Map<string, { readonly key: string; readonly value: JsonValue }>();
  const compactEntries = new Map<string, { readonly key: string; readonly value: JsonValue }>();

  for (const [key, value] of Object.entries(record)) {
    if (!isPresentValue(value)) continue;
    presentEntries.push([key, value]);
    const norm = normalizeFieldKey(key);
    if (norm.length > 0 && !normalizedEntries.has(norm)) {
      normalizedEntries.set(norm, { key, value });
    }
    const compact = compactIdentifier(norm);
    if (compact.length > 0 && !compactEntries.has(compact)) {
      compactEntries.set(compact, { key, value });
    }
    const stripped = normalizeFieldKey(key.replace(TRAILING_PAREN_RE, ""));
    if (stripped.length > 0 && stripped !== norm && !normalizedEntries.has(stripped)) {
      normalizedEntries.set(stripped, { key, value });
    }
    const strippedCompact = compactIdentifier(stripped);
    if (strippedCompact.length > 0 && !compactEntries.has(strippedCompact)) {
      compactEntries.set(strippedCompact, { key, value });
    }
  }

  if (presentEntries.length === 0) return { found: false };

  const equivKeys = getEquivalentFieldKeys(field, aliasIndex);

  // Tier 2: Normalized snake_case and compact identifier match across equivalent keys/aliases.
  for (const equiv of equivKeys) {
    const match = normalizedEntries.get(equiv);
    if (match !== undefined) return { found: true, key: match.key, value: match.value };
  }
  for (const equiv of equivKeys) {
    const match = compactEntries.get(compactIdentifier(equiv));
    if (match !== undefined) return { found: true, key: match.key, value: match.value };
  }

  // Tier 3: Tokenized raw-key match with suffix preference and address-suffix guard.
  const requestedIsAddress = isAddressRequestedField(equivKeys);
  let bestEntry: { readonly key: string; readonly value: JsonValue; readonly score: number } | undefined;
  for (const [key, value] of presentEntries) {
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

  // Tier 4a: Non-action address fallback for requested address/link fields.
  if (requestedIsAddress) {
    for (const [key, value] of presentEntries) {
      if (isNonActionAddress(value)) {
        return { found: true, key, value: value.trim() };
      }
    }
    return { found: false };
  }

  // Tier 4b: Value-label fallback (`<number> <field-or-alias>`).
  return resolveByValueLabelFallback(presentEntries, equivKeys);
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
