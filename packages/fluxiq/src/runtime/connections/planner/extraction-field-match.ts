import type { GoalConstraintOperator, GoalFilterValueKind } from "@fluxiq/contracts/connections";
import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { analyzeText, extractTypedValues, lemmatizeToken, parseFormattedNumber } from "../grounding/index.ts";
import {
  classifyConceptClauses,
  getEquivalentFieldKeys,
  normalizeFieldKey,
  type FieldAliasIndex
} from "./constraints.ts";
import {
  ADDRESS_SUFFIX_TOKENS,
  FALLBACK_MATCH_HELPERS,
  TRAILING_PAREN_RE,
  isActionAddress,
  isAddressLikeValue,
  isAllLinesKey,
  isNonActionAddress,
  isNonAddressString,
  matchesFieldTokenSet,
  normalizeComparisonText,
  resolveByTitleFallback,
  resolveTier4FieldFallback,
  tokenizeFieldKey,
  type FallbackThresholds,
  type IndexedRecordEntries,
  type PrimaryTitleMatch,
  type ResolvedRecordField
} from "./field-match-fallbacks.ts";

const {
  AGENTIVE_BY_PREFIX_TOKENS,
  FORMATTED_NUM_SOURCE,
  IDENTIFIER_FIELD_TOKENS,
  NUMBER_ID_SUFFIX_TOKENS,
  buildCompoundLabelExpr,
  classifyTooltipTitleKey,
  isCompoundDateWithPrefix,
  isCreatorLikeField,
  isDataAttributeKey,
  isDateLikeText,
  isNoisyDataAttributeKey,
  isNonDateOrProseCompoundField,
  matchValueLabelInText,
  resolveByDateValueFallback,
  resolveClaimedProseKey
} = FALLBACK_MATCH_HELPERS;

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
const RATING_FIELD_TOKENS: ReadonlySet<string> = new Set([
  "rating", "ratings", "star", "stars", "star_rating"
]);
const PLAIN_RATING_NUM_RE = /^\d(?:\.\d{1,2})?$|^10(?:\.0{1,2})?$/;
const HAS_DIGIT_RE = /\d/;
const COMPOUND_QUALIFIER_PREFIXES: ReadonlySet<string> = new Set(
  "base unit list sale net gross min max avg average final total retail regular original current offer member promo display item product star overall customer stock available primary main".split(" ")
);
const HEADING_LEVEL_TOKEN_RE = /^h([1-6])$/;
const PERSON_NAME_RE = /^[A-Z][a-z]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][a-z'-]+){1,2}$/;
const WORD_SPLIT_RE = /\s+/;
const BY_VALUE_CAPTURE_RE_TAIL =
  "\\s+by\\s+([^\\n|,;·•()]+?)(?=\\s+(?:on|at|in|from|ago|via)\\b|\\s+-\\s|$|[\\n|,;·•()])";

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
const AUTHOR_FAMILY_KEYS = ["author", "publisher", "maintainer", "creator", "owner", "username", "user"] as const;
const PROSE_FAMILY_KEYS = [
  "description", "summary", "synopsis", "excerpt", "overview", "abstract",
  "rationale", "citation", "reason", "motivation"
] as const;
const RATIONALE_FAMILY_KEYS = [
  "rationale", "citation", "reason", "motivation",
  "description", "summary", "synopsis", "excerpt", "overview", "abstract"
] as const;

const SEMANTIC_HEAD_NOUN_EXPANSIONS: Readonly<Record<string, readonly string[]>> = {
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
  reason: RATIONALE_FAMILY_KEYS, motivation: RATIONALE_FAMILY_KEYS
};
const NUMERIC_BY_PREFIX_TOKENS: ReadonlySet<string> = new Set(
  "imported import used use referenced reference required require depended depend cited cite called call backed back powered sorted sort grouped group ordered order filtered filter ranked rank downloaded download viewed view liked like starred star forked fork followed follow subscribed subscribe watched watch".split(" ")
);
const GENERIC_ID_PREFIX_TOKENS: ReadonlySet<string> = new Set(
  "item row entry list record the my current primary main".split(" ")
);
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

const isPresentValue = (value: JsonValue | undefined): boolean =>
  value !== undefined && value !== null && !(typeof value === "string" && value.trim().length === 0);

const TRAILING_PLURAL_S_RE = /^((?:.+_)?[a-z][a-z0-9]+)_s$/;

function stripTrailingPluralSuffix(normalizedKey: string): string {
  const match = TRAILING_PLURAL_S_RE.exec(normalizedKey);
  return match?.[1] ?? normalizedKey;
}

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
  requestedIsAddress: boolean,
  isDataAttr: boolean
): number {
  const keyEndsWithAddress = hasAddressSuffix(keyTokens);
  const valueIsAddress = isAddressLikeValue(value);
  if (keyEndsWithAddress && !requestedIsAddress && valueIsAddress) return -1;
  if (keyEndsWithAddress && requestedIsAddress && !valueIsAddress) return -1;
  const requestedIsTitleLike =
    !requestedIsAddress && matchesFieldTokenSet(equivKeys, TITLE_FIELD_TOKENS, TITLE_FIELD_TOKENS);
  const tooltipKind = requestedIsTitleLike ? classifyTooltipTitleKey(keyTokens, value) : "none";
  if (tooltipKind === "widget") return -1;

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
          if (keyToken === reqTokens[offset]) continue;
          allExact = false;
          if (keyLemmas[start + offset] !== reqLemmas[offset]) {
            allMatch = false;
            break;
          }
        }
        if (!allMatch) continue;
        const base = isPrimary ? (allExact ? 440 : 400) : allExact ? 320 : 290;
        const candidateScore =
          base + (reqTokens.length - 1) * 40 + positionScore(start + reqTokens.length, keyTokens) - aliasPenalty;
        if (candidateScore > bestScore) bestScore = candidateScore;
      }
    }

    // Prefix-of-token (`titleline` -> `title`) or clean-qualifier suffix-of-token (`baseprice` -> `price`) match.
    if (reqTokens.length === 1) {
      const reqToken = reqTokens[0];
      if (reqToken !== undefined && reqToken.length >= 4) {
        for (let idx = 0; idx < keyTokens.length; idx += 1) {
          const keyToken = keyTokens[idx];
          if (keyToken === undefined || keyToken.length <= reqToken.length) continue;
          let base = -1;
          if (keyToken.startsWith(reqToken)) {
            base = isPrimary ? 340 : 200;
          } else if (
            keyToken.endsWith(reqToken) &&
            COMPOUND_QUALIFIER_PREFIXES.has(keyToken.slice(0, keyToken.length - reqToken.length))
          ) {
            base = isPrimary ? 300 : 180;
          }
          if (base < 0) continue;
          const candidateScore = base + positionScore(idx + 1, keyTokens) - aliasPenalty;
          if (candidateScore > bestScore) bestScore = candidateScore;
        }
      }
    }
  }

  // Generic address-suffix match when an address/link field was requested without explicit alias match.
  if (bestScore < 0 && requestedIsAddress && keyEndsWithAddress && valueIsAddress) bestScore = 150;

  // Heading-level (`h1`..`h6`) or reference-term (`term`/`dt`) fallback when a title/heading field is requested.
  if (bestScore < 0 && requestedIsTitleLike && !isDataAttr && typeof value === "string" && !valueIsAddress) {
    const allLinesPenalty = isAllLinesKey(keyTokens.join("_")) ? 40 : 0;
    for (let idx = 0; idx < keyTokens.length; idx += 1) {
      const keyToken = keyTokens[idx];
      if (keyToken === undefined) continue;
      const headingMatch = HEADING_LEVEL_TOKEN_RE.exec(keyToken);
      if (headingMatch !== null) {
        const candidateScore = 290 - Number(headingMatch[1]) * 5 + positionScore(idx + 1, keyTokens) - allLinesPenalty;
        if (candidateScore > bestScore) bestScore = candidateScore;
      }
    }
    if (bestScore < 0 && keyTokens.length === 1 && (keyTokens[0] === "term" || keyTokens[0] === "dt")) {
      bestScore = 310;
    }
  }

  if (bestScore < 0) return -1;

  if (requestedIsTitleLike) {
    if (tooltipKind === "generic") bestScore -= 300;
    else if (!isDataAttr) {
      const hm = keyTokens.map((tok) => HEADING_LEVEL_TOKEN_RE.exec(tok)).find((m) => m !== null);
      if (hm !== undefined && hm !== null) bestScore += Number(hm[1]) <= 3 ? 40 : 20;
    }
  } else if (!requestedIsAddress && matchesFieldTokenSet(equivKeys, RATING_FIELD_TOKENS, RATING_FIELD_TOKENS)) {
    if (typeof value === "string" && !valueIsAddress) {
      const trimmed = value.trim();
      if (extractTypedValues(trimmed).ratings.length > 0) bestScore += 100;
      else if (PLAIN_RATING_NUM_RE.test(trimmed)) bestScore += 30;
      else if (!HAS_DIGIT_RE.test(trimmed)) bestScore -= 60;
    } else if (typeof value === "number" && value >= 0 && value <= 10) {
      bestScore += 30;
    }
  }

  if (isDataAttr) bestScore -= 210;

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

  const registerKey = (normKey: string, key: string, value: JsonValue): void => {
    if (normKey.length === 0) return;
    if (!normalizedEntries.has(normKey)) normalizedEntries.set(normKey, { key, value });
    const bucket = normalizedValuesByKey.get(normKey) ?? [];
    if (!normalizedValuesByKey.has(normKey)) normalizedValuesByKey.set(normKey, bucket);
    bucket.push(value);
    const compact = compactIdentifier(normKey);
    if (compact.length > 0 && !compactEntries.has(compact)) compactEntries.set(compact, { key, value });
  };

  const pendingPluralAliases: Array<{ readonly alias: string; readonly key: string; readonly value: JsonValue }> = [];

  for (const [key, value] of Object.entries(record)) {
    if (!isPresentValue(value)) continue;
    presentEntries.push([key, value]);
    rawEntries.set(key, value);
    const norm = normalizeFieldKey(key);
    registerKey(norm, key, value);
    const stripped = normalizeFieldKey(key.replace(TRAILING_PAREN_RE, ""));
    if (stripped.length > 0 && stripped !== norm) registerKey(stripped, key, value);
    const pluralBase = stripTrailingPluralSuffix(stripped.length > 0 ? stripped : norm);
    if (pluralBase.length > 0 && pluralBase !== norm && pluralBase !== stripped) {
      pendingPluralAliases.push({ alias: pluralBase, key, value });
    }
  }

  for (const { alias, key, value } of pendingPluralAliases) registerKey(alias, key, value);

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
  const requestedExplicitDataAttr = equivKeys.some((eq) => eq.startsWith("data_"));
  let bestEntry: { readonly key: string; readonly value: JsonValue; readonly score: number } | undefined;
  for (const [key, value] of indexed.presentEntries) {
    const isDataAttr = isDataAttributeKey(key);
    if (isDataAttr && !requestedExplicitDataAttr && isNoisyDataAttributeKey(key)) continue;
    const keyTokens = tokenizeFieldKey(key, isDataAttr);
    if (keyTokens.length === 0) continue;
    const keyLemmas = keyTokens.map(lemmatizeToken);
    const score = scoreTokenizedEntry(
      keyTokens,
      keyLemmas,
      value,
      equivKeys,
      requestedIsAddress,
      isDataAttr && !requestedExplicitDataAttr
    );
    if (score > 0 && (bestEntry === undefined || score > bestEntry.score)) {
      bestEntry = { key, value, score };
    }
  }
  return bestEntry !== undefined ? { found: true, key: bestEntry.key, value: bestEntry.value } : { found: false };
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
  const fallbackTitle = resolveByTitleFallback(indexed);
  if (fallbackTitle.found && fallbackTitle.key !== undefined && typeof fallbackTitle.value === "string") {
    return { key: fallbackTitle.key, normText: normalizeComparisonText(fallbackTitle.value) };
  }
  return undefined;
}

function resolveCompoundValuePhraseFallback(
  indexed: IndexedRecordEntries,
  field: string,
  equivKeys: readonly string[]
): ResolvedRecordField {
  const tokens = tokenizeFieldKey(field);
  if (tokens.length < 2) return { found: false };

  // 1. Compound `<prefix>_by` phrases (numeric first, then authorship handle/name).
  if (tokens[tokens.length - 1] === "by") {
    const prefixTokens = tokens.slice(0, -1);
    const prefixExpr = buildCompoundLabelExpr(prefixTokens);
    const numericByRe = new RegExp(`\\b${prefixExpr}\\s+by\\s*[:=#-]?\\s*${FORMATTED_NUM_SOURCE}(?![\\w.])`, "i");
    for (const [key, value] of indexed.presentEntries) {
      if (isDataAttributeKey(key) || !isNonAddressString(value)) continue;
      const match = numericByRe.exec(value.trim());
      if (match !== null) return { found: true, key, value: match[0] };
    }
    const firstPrefix = prefixTokens[0];
    if (firstPrefix === undefined || !NUMERIC_BY_PREFIX_TOKENS.has(firstPrefix)) {
      const valueByRe = new RegExp(`\\b${prefixExpr}${BY_VALUE_CAPTURE_RE_TAIL}`, "i");
      for (const [key, value] of indexed.presentEntries) {
        if (isDataAttributeKey(key) || !isNonAddressString(value)) continue;
        const match = valueByRe.exec(value.trim());
        const captured = match?.[1]?.trim();
        if (captured !== undefined && captured.length > 0 && captured.length <= CREATOR_LABEL_MAX_CHARS) {
          return { found: true, key, value: captured };
        }
      }
    }
  }

  // 2. Compound identifier qualifier prefix (e.g. `rfcNumber` -> "RFC 9110", `sectionNumber` -> "Section 9.1").
  const lastToken = tokens[tokens.length - 1];
  if (lastToken !== undefined && (NUMBER_ID_SUFFIX_TOKENS.has(lastToken) || IDENTIFIER_FIELD_TOKENS.has(lastToken))) {
    const prefixTokens = tokens.slice(0, -1).filter((tok) => tok.length >= 2 && !GENERIC_ID_PREFIX_TOKENS.has(tok));
    if (prefixTokens.length > 0) {
      const idPhraseRe = new RegExp(`\\b(${buildCompoundLabelExpr(prefixTokens)}[\\s:#/-]+\\d[\\w.-]*)(?![\\w.-])`, "i");
      for (const [key, value] of indexed.presentEntries) {
        if (isDataAttributeKey(key) || !isNonAddressString(value)) continue;
        const match = idPhraseRe.exec(value.trim());
        if (match?.[1] !== undefined) return { found: true, key, value: match[1] };
      }
    }
  }

  // 3. Multi-token value-label phrases (e.g. `"123 stars today"` / `"stars today: 123"`).
  if (!isNonDateOrProseCompoundField(field, equivKeys)) return { found: false };
  const multiTargets = equivKeys.map((eq) => tokenizeFieldKey(eq)).filter((parts) => parts.length > 1);
  if (multiTargets.length === 0) return { found: false };
  for (const [key, value] of indexed.presentEntries) {
    if (isDataAttributeKey(key) || typeof value !== "string" || isAddressLikeValue(value)) continue;
    const matched = matchValueLabelInText(value, new Set(), multiTargets, true);
    if (matched !== undefined) return { found: true, key, value: matched };
  }
  return { found: false };
}

function resolveSemanticHeadNounKeyMatch(
  indexed: IndexedRecordEntries,
  field: string
): ResolvedRecordField {
  const tokens = tokenizeFieldKey(field);
  const head = tokens[tokens.length - 1];
  if (head === undefined) return { found: false };
  let expanded: readonly string[] | undefined =
    SEMANTIC_HEAD_NOUN_EXPANSIONS[head] ?? SEMANTIC_HEAD_NOUN_EXPANSIONS[lemmatizeToken(head)];
  if (expanded === undefined && head === "by" && tokens.length === 2 && tokens[0] !== undefined) {
    if (AGENTIVE_BY_PREFIX_TOKENS.has(tokens[0])) expanded = AUTHOR_FAMILY_KEYS;
  }
  if (expanded === undefined) return { found: false };
  return resolveTiers2And3(indexed, expanded, false);
}

function isLikelyPersonName(trimmed: string): boolean {
  if (!PERSON_NAME_RE.test(trimmed)) return false;
  const words = trimmed.split(WORD_SPLIT_RE);
  if (words.length < 2 || words.length > 4) return false;
  return words.every((word) => {
    const clean = word.toLowerCase().replace(/\.$/, "");
    return clean.length <= 1 || !NON_PERSON_NAME_WORDS.has(clean);
  });
}

function resolveByAuthorPersonNameFallback(
  indexed: IndexedRecordEntries,
  equivKeys: readonly string[],
  getPrimaryTitle: () => PrimaryTitleMatch | undefined
): ResolvedRecordField {
  if (!isCreatorLikeField(equivKeys)) return { found: false };
  const primaryTitle = getPrimaryTitle();
  const claimedProseKey = resolveClaimedProseKey(indexed, getPrimaryTitle, TIER4_THRESHOLDS);
  let best: { readonly key: string; readonly value: string; readonly score: number } | undefined;
  for (const [key, value] of indexed.presentEntries) {
    if (isDataAttributeKey(key) || !isNonAddressString(value) || isAllLinesKey(normalizeFieldKey(key))) continue;
    if (primaryTitle !== undefined && key === primaryTitle.key) continue;
    if (claimedProseKey !== undefined && key === claimedProseKey) continue;
    const keyTokens = tokenizeFieldKey(key);
    if (keyTokens.some((tok) => NON_PERSON_KEY_TOKENS.has(tok))) continue;
    const trimmed = value.trim();
    if (trimmed.length > CREATOR_LABEL_MAX_CHARS) continue;
    if (primaryTitle !== undefined && normalizeComparisonText(trimmed) === primaryTitle.normText) continue;
    if (isDateLikeText(trimmed) || !isLikelyPersonName(trimmed)) continue;
    const hintBonus = keyTokens.some((tok) => PERSON_KEY_HINT_TOKENS.has(tok)) ? 10 : 0;
    if (best === undefined || hintBonus > best.score) best = { key, value: trimmed, score: hintBonus };
  }
  return best !== undefined ? { found: true, key: best.key, value: best.value } : { found: false };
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

  const baseEquivKeys = getEquivalentFieldKeys(field, aliasIndex);
  const pluralFieldBase = stripTrailingPluralSuffix(normalizeFieldKey(field));
  const equivKeys =
    pluralFieldBase.length > 0 && !baseEquivKeys.includes(pluralFieldBase)
      ? [...baseEquivKeys, ...getEquivalentFieldKeys(pluralFieldBase, aliasIndex).filter((k) => !baseEquivKeys.includes(k))]
      : baseEquivKeys;
  const requestedIsAddress = isAddressRequestedField(equivKeys);

  let cachedPrimaryTitle: PrimaryTitleMatch | undefined;
  let resolvedPrimaryTitle = false;
  const getPrimaryTitle = (): PrimaryTitleMatch | undefined => {
    if (!resolvedPrimaryTitle) {
      resolvedPrimaryTitle = true;
      cachedPrimaryTitle = resolvePrimaryTitle(record, indexed, aliasIndex);
    }
    return cachedPrimaryTitle;
  };
  const compoundDateFirst = isCompoundDateWithPrefix(field);

  // Tiers 2 & 3: Normalized/compact identifier and tokenized key matching.
  const directTierMatch = resolveTiers2And3(indexed, equivKeys, requestedIsAddress);
  if (directTierMatch.found) {
    if (
      compoundDateFirst &&
      directTierMatch.key !== undefined &&
      normalizeFieldKey(directTierMatch.key) !== normalizeFieldKey(field)
    ) {
      const dateMatch = resolveByDateValueFallback(indexed, field, equivKeys, getPrimaryTitle, TIER4_THRESHOLDS);
      const prefixTokens = tokenizeFieldKey(field).filter(
        (tok) => tok.length >= DATE_PREFIX_MIN_TOKEN_LENGTH && tok !== "date" && tok !== "time" && tok !== "timestamp" && tok !== "year"
      );
      if (dateMatch.found && typeof dateMatch.value === "string") {
        const lowerValue = dateMatch.value.toLowerCase();
        if (prefixTokens.some((tok) => lowerValue.includes(tok))) return dateMatch;
      }
    }
    return directTierMatch;
  }

  // Tier 4a: Non-action address fallback for requested address fields.
  if (requestedIsAddress) {
    for (const [key, value] of indexed.presentEntries) {
      if (isNonActionAddress(value)) {
        return { found: true, key, value: value.trim() };
      }
    }
    return { found: false };
  }

  // Tier 4b: Compound value-phrase match before semantic head-noun expansion.
  const compoundPhraseMatch = resolveCompoundValuePhraseFallback(indexed, field, equivKeys);
  if (compoundPhraseMatch.found) return compoundPhraseMatch;

  // Tier 4c: For compound date fields (e.g. publishDate/releaseDate), prefer prefix-hit date cells first.
  if (compoundDateFirst) {
    const dateValueMatch = resolveByDateValueFallback(indexed, field, equivKeys, getPrimaryTitle, TIER4_THRESHOLDS);
    if (dateValueMatch.found) return dateValueMatch;
  }

  // Tier 4d: Semantic head-noun key expansion (e.g. functionName/packagePath -> title family).
  const headNounMatch = resolveSemanticHeadNounKeyMatch(indexed, field);
  if (headNounMatch.found) return headNounMatch;

  // Tier 4e: Domain-neutral type/companion fallbacks.
  const fallbackMatch = resolveTier4FieldFallback(indexed, field, equivKeys, getPrimaryTitle, TIER4_THRESHOLDS);
  if (fallbackMatch.found) return fallbackMatch;

  // Tier 4f: Utility-CSS-resilient 2-4 word Title-Cased person name fallback for creator fields.
  return resolveByAuthorPersonNameFallback(indexed, equivKeys, getPrimaryTitle);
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
    extracted.dates.length > 0 || extracted.dateTimes.length > 0 ||
    extracted.relativeTimes.length > 0 || extracted.durations.length > 0 ||
    extracted.currencies.length > 0 || extracted.ratings.length > 0 ||
    extracted.percents.length > 0 || extracted.metrics.length > 0 ||
    extracted.counts.length > 0 || extracted.abbreviatedNumbers.length > 0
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

function collectActiveConceptLemmas(
  text: string,
  expectedTokens: readonly string[]
): ReadonlySet<string> {
  const active = new Set<string>();
  for (const clause of classifyConceptClauses(text, expectedTokens)) {
    for (const token of clause.tokens) {
      const lemma = canonicalConceptLemma(token);
      if (lemma.length === 0) continue;
      // A later counter-factual/negated clause in the same text explicitly retracts concepts it mentions
      // (e.g. "staging module test; no production deployment") without affecting unrelated earlier clauses
      // (e.g. "Deployed to production. No issues occurred.").
      if (clause.counterfactual) active.delete(lemma);
      else active.add(lemma);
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

  const activeLemmas = new Set<string>();
  for (const text of texts) {
    for (const lemma of collectActiveConceptLemmas(text, expectedAnalyzed.tokens)) {
      activeLemmas.add(lemma);
    }
  }
  if (activeLemmas.size === 0) return false;

  if (sawPrepAfterHead && headLemmas.length > 0 && tailLemmas.length > 0) {
    return headLemmas.every((lemma) => lemmaMatchesActiveSet(lemma, activeLemmas, isSubtypeOf));
  }
  return allContentLemmas.every((lemma) => lemmaMatchesActiveSet(lemma, activeLemmas, isSubtypeOf));
}
