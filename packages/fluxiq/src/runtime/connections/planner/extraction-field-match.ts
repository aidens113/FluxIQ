import type { GoalConstraintOperator, GoalFilterValueKind } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { analyzeText, extractTypedValues, lemmatizeToken, parseFormattedNumber } from "../grounding/index.ts";
import {
  getEquivalentFieldKeys,
  normalizeFieldKey,
  type FieldAliasIndex
} from "./constraints.ts";
import {
  ADDRESS_SUFFIX_TOKENS,
  TRAILING_PAREN_RE,
  isActionAddress,
  isAddressLikeValue,
  isAllLinesKey,
  isNonActionAddress,
  isNonAddressString,
  matchesFieldTokenSet,
  normalizeComparisonText,
  resolveTier4FieldFallback,
  tokenizeFieldKey,
  type FallbackThresholds,
  type IndexedRecordEntries,
  type PrimaryTitleMatch,
  type ResolvedRecordField
} from "./field-match-fallbacks.ts";

export type { ResolvedRecordField };

const ADDRESS_FIELD_TOKENS: ReadonlySet<string> = new Set([
  "url", "href", "link", "src", "uri", "address", "resource_ref", "source", "permalink"
]);
const SHORT_NOISE_TOKEN_RE = /^(?:[a-z]|\d+)$/;
const LEADING_FORMATTED_NUMBER_RE =
  /^\s*[~≈]?\s*([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)([kKmMbBtT])?(?:\+|\b)/;
const LABELED_SEP_NUMBER_RE =
  /[:=#]\s*[~≈]?\s*([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)([kKmMbBtT])?(?:\+|\b)/;
const TITLE_FIELD_TOKENS: ReadonlySet<string> = new Set([
  "title", "name", "heading", "label", "subject"
]);
const HEADING_LEVEL_TOKEN_RE = /^h([1-6])$/;

const CREATOR_LABEL_MAX_CHARS = 60;
const PROSE_MIN_WORDS = 4;
const PROSE_MIN_CHARS = 24;
const DATE_PREFIX_MIN_TOKEN_LENGTH = 3;
const DATE_PREFIX_STEM_MIN_LENGTH = 4;

const TIER4_THRESHOLDS: FallbackThresholds = {
  creatorLabelMaxChars: CREATOR_LABEL_MAX_CHARS,
  proseMinWords: PROSE_MIN_WORDS,
  proseMinChars: PROSE_MIN_CHARS,
  datePrefixMinTokenLength: DATE_PREFIX_MIN_TOKEN_LENGTH,
  datePrefixStemMinLength: DATE_PREFIX_STEM_MIN_LENGTH
};

const NUMERIC_OPERATORS: ReadonlySet<GoalConstraintOperator> = new Set([
  "lt", "lte", "gt", "gte", "eq", "neq"
]);

const CONCEPT_PREPOSITIONS: ReadonlySet<string> = new Set([
  "on", "in", "at", "to", "from", "into", "onto", "for", "with", "by",
  "under", "over", "through", "across", "near", "within", "about", "of"
]);
const CONCEPT_STOP_WORDS: ReadonlySet<string> = new Set([
  ...CONCEPT_PREPOSITIONS,
  "the", "a", "an", "that", "which", "who", "this", "these", "those",
  "is", "are", "was", "were", "be", "been", "being",
  "has", "have", "had", "as", "and", "or"
]);
const CONCEPT_CLAUSE_SPLIT_RE = /(?:[!?\n;]+|(?<!\d)\.(?!\d))+/;

const CONCEPT_COUNTERFACTUAL_TOKEN_FAMILY: ReadonlyMap<string, string> = new Map<string, string>([
  // Negation / non-occurrence
  ["not", "not"],
  ["never", "never"],
  ["no", "no"],
  ["without", "without"],
  ["cannot", "cannot"],
  ["unable", "unable"],
  // Aborted / failed / cancelled
  ["abort", "abort"],
  ["aborted", "abort"],
  ["aborting", "abort"],
  ["aborts", "abort"],
  ["cancel", "cancel"],
  ["canceled", "cancel"],
  ["cancelled", "cancel"],
  ["canceling", "cancel"],
  ["cancelling", "cancel"],
  ["cancels", "cancel"],
  ["fail", "fail"],
  ["failed", "fail"],
  ["failing", "fail"],
  ["fails", "fail"],
  ["failure", "fail"],
  ["failures", "fail"],
  ["unsuccessful", "unsuccessful"],
  ["unsuccessfully", "unsuccessful"],
  ["scrubbed", "scrubbed"],
  ["incomplete", "incomplete"],
  ["uncompleted", "incomplete"],
  // Rehearsal / attempt / uncompleted / planned
  ["rehearsal", "rehearsal"],
  ["rehearsals", "rehearsal"],
  ["rehearse", "rehearsal"],
  ["rehearsed", "rehearsal"],
  ["rehearsing", "rehearsal"],
  ["practice", "practice"],
  ["practiced", "practice"],
  ["practicing", "practice"],
  ["simulate", "simulate"],
  ["simulated", "simulate"],
  ["simulating", "simulate"],
  ["simulation", "simulate"],
  ["simulations", "simulate"],
  ["mock", "mock"],
  ["mocked", "mock"],
  ["mocking", "mock"],
  ["mocks", "mock"],
  ["attempt", "attempt"],
  ["attempted", "attempt"],
  ["attempting", "attempt"],
  ["attempts", "attempt"],
  ["planned", "planned"],
  ["proposed", "proposed"],
  ["intended", "intended"],
  ["scheduled", "scheduled"]
]);

const CONCEPT_COUNTERFACTUAL_PHRASES: readonly { readonly family: string; readonly tokens: readonly string[] }[] = [
  { family: "dry_run", tokens: ["dry", "run"] },
  { family: "dry_run", tokens: ["dry", "runs"] }
];

const isPresentValue = (value: JsonValue | undefined): boolean =>
  value !== undefined && value !== null && !(typeof value === "string" && value.trim().length === 0);

function compactIdentifier(normalizedKey: string): string {
  return normalizedKey.replace(/_/g, "");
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
): PrimaryTitleMatch | undefined {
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

/**
 * Resolves a field value on a record using a deterministic 4-tier domain-neutral matcher:
 * 1. Exact record key match.
 * 2. Normalized identifier match (snake_case, parenthetical-stripped, and compact alphanumeric across aliases).
 * 3. Tokenized raw-key match preferring suffix/trailing matches, guarded against address-suffix false positives.
 * 4. Domain-neutral value/companion fallbacks (address, profile creator, prose summary, date/year,
 *    duration, structured identifier, and `<number> <label>` metric fallback).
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

  let cachedPrimaryTitle: PrimaryTitleMatch | undefined;
  let resolvedPrimaryTitle = false;
  const getPrimaryTitle = (): PrimaryTitleMatch | undefined => {
    if (!resolvedPrimaryTitle) {
      resolvedPrimaryTitle = true;
      cachedPrimaryTitle = resolvePrimaryTitle(record, indexed, aliasIndex);
    }
    return cachedPrimaryTitle;
  };

  return resolveTier4FieldFallback(indexed, field, equivKeys, getPrimaryTitle, TIER4_THRESHOLDS);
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

/** Collects all present non-address string values on a record in insertion order (deduplicated). */
export function collectRecordTextValues(record: JsonObject): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of Object.values(record)) {
    if (!isNonAddressString(value)) continue;
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

function canonicalConceptLemma(token: string): string {
  const once = lemmatizeToken(token);
  return lemmatizeToken(once);
}

function containsTokenSequence(tokens: readonly string[], sequence: readonly string[]): boolean {
  if (sequence.length === 0 || sequence.length > tokens.length) return false;
  const maxStart = tokens.length - sequence.length;
  for (let start = 0; start <= maxStart; start += 1) {
    let matched = true;
    for (let offset = 0; offset < sequence.length; offset += 1) {
      if (tokens[start + offset] !== sequence[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

function collectAllowedCounterfactualFamilies(expectedTokens: readonly string[]): ReadonlySet<string> {
  const allowed = new Set<string>();
  for (const token of expectedTokens) {
    const family = CONCEPT_COUNTERFACTUAL_TOKEN_FAMILY.get(token);
    if (family !== undefined) allowed.add(family);
  }
  for (const phrase of CONCEPT_COUNTERFACTUAL_PHRASES) {
    if (containsTokenSequence(expectedTokens, phrase.tokens)) {
      allowed.add(phrase.family);
    }
  }
  return allowed;
}

function clauseHasCounterfactualCue(
  clauseTokens: readonly string[],
  allowedFamilies: ReadonlySet<string>
): boolean {
  for (const token of clauseTokens) {
    const family = CONCEPT_COUNTERFACTUAL_TOKEN_FAMILY.get(token);
    if (family !== undefined && !allowedFamilies.has(family)) return true;
  }
  for (const phrase of CONCEPT_COUNTERFACTUAL_PHRASES) {
    if (!allowedFamilies.has(phrase.family) && containsTokenSequence(clauseTokens, phrase.tokens)) {
      return true;
    }
  }
  return false;
}

function collectActiveConceptLemmas(
  text: string,
  allowedCounterfactualFamilies: ReadonlySet<string>
): ReadonlySet<string> {
  const active = new Set<string>();
  const clauses = text.split(CONCEPT_CLAUSE_SPLIT_RE);
  for (const clause of clauses) {
    const tokens = analyzeText(clause).tokens;
    if (tokens.length === 0) continue;
    if (clauseHasCounterfactualCue(tokens, allowedCounterfactualFamilies)) {
      // A later counter-factual/negated clause in the same text explicitly retracts concepts it mentions
      // (e.g. "staging module test; no production deployment") without affecting unrelated earlier clauses
      // (e.g. "Deployed to production. No issues occurred.").
      for (const token of tokens) {
        const lemma = canonicalConceptLemma(token);
        if (lemma.length > 0) active.delete(lemma);
      }
      continue;
    }
    for (const token of tokens) {
      const lemma = canonicalConceptLemma(token);
      if (lemma.length > 0) active.add(lemma);
    }
  }
  return active;
}

function lemmaMatchesActiveSet(
  conceptLemma: string,
  activeLemmas: ReadonlySet<string>,
  isSubtypeOf?: (child: string, ancestor: string) => boolean
): boolean {
  if (activeLemmas.has(conceptLemma)) return true;
  const silentEForm = `${conceptLemma}e`;
  if (activeLemmas.has(silentEForm)) return true;
  if (conceptLemma.endsWith("e")) {
    const dropped = conceptLemma.slice(0, -1);
    if (dropped.length > 0 && lemmatizeToken(`${dropped}ed`) === dropped && activeLemmas.has(dropped)) {
      return true;
    }
  }
  if (isSubtypeOf !== undefined) {
    for (const actualLemma of activeLemmas) {
      if (isSubtypeOf(actualLemma, conceptLemma) || isSubtypeOf(actualLemma, silentEForm)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Evaluates semantic `matches_concept` across one or more non-address candidate texts.
 * Splits candidate texts into clauses and excludes negated, aborted, rehearsal, or irrealis
 * clauses unless the target concept itself requests those cues. Preserves strictness for
 * single-word concepts and non-prepositional phrases while allowing prepositional verb phrases
 * (e.g. "deployed to production") to match records expressing the head action lemma or a
 * taxonomy subtype without repeating an implicit table-level subject.
 */
export function evaluateConceptMatchAcrossTexts(
  texts: readonly string[],
  expected: string,
  isSubtypeOf?: (child: string, ancestor: string) => boolean
): boolean {
  if (texts.length === 0) return false;
  const expectedAnalyzed = analyzeText(expected);
  const headLemmas: string[] = [];
  const tailLemmas: string[] = [];
  let sawPrepAfterHead = false;

  for (const token of expectedAnalyzed.tokens) {
    if (CONCEPT_STOP_WORDS.has(token)) {
      if (headLemmas.length > 0 && CONCEPT_PREPOSITIONS.has(token)) {
        sawPrepAfterHead = true;
      }
      continue;
    }
    const lemma = canonicalConceptLemma(token);
    if (lemma.length === 0) continue;
    if (!sawPrepAfterHead) headLemmas.push(lemma);
    else tailLemmas.push(lemma);
  }

  const allContentLemmas = [...headLemmas, ...tailLemmas];
  if (allContentLemmas.length === 0) return false;

  const allowedCounterfactualFamilies = collectAllowedCounterfactualFamilies(expectedAnalyzed.tokens);
  const activeLemmas = new Set<string>();
  for (const text of texts) {
    for (const lemma of collectActiveConceptLemmas(text, allowedCounterfactualFamilies)) {
      activeLemmas.add(lemma);
    }
  }
  if (activeLemmas.size === 0) return false;

  if (sawPrepAfterHead && headLemmas.length > 0 && tailLemmas.length > 0) {
    return headLemmas.every((lemma) => lemmaMatchesActiveSet(lemma, activeLemmas, isSubtypeOf));
  }
  return allContentLemmas.every((lemma) => lemmaMatchesActiveSet(lemma, activeLemmas, isSubtypeOf));
}
