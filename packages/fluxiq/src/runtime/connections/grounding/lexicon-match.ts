import type {
  ConceptLexiconEntry,
  EvidenceGrade,
  KnowledgeLayer,
  LexiconPartOfSpeech,
  Polarity
} from "@fluxiq/contracts/connections";
import { findNegatedTokenIndices, flipPolarity } from "./negation.ts";
import { analyzeText, type NormalizedText } from "./normalize.ts";

/** Optional context signals used for deterministic word sense disambiguation (WSD). */
export interface LexiconMatchContext {
  readonly role?: string;
  readonly offeredActions?: readonly string[];
  readonly coOccurringConcepts?: readonly string[];
  readonly preferredLayers?: readonly KnowledgeLayer[];
  readonly maxSensesPerSpan?: number;
}

export interface LexiconMatch {
  readonly concept: string;
  readonly polarity: Polarity;
  readonly strength: number;
  readonly matchedPhrase: string;
  readonly entryId: string;
}

interface SpanMatch {
  readonly startIndex: number;
  readonly exactTokens: boolean;
  readonly contiguous: boolean;
  readonly phraseLength: number;
}

interface ScoredCandidate {
  readonly match: LexiconMatch;
  readonly spanStart: number;
  readonly spanLength: number;
  readonly contiguous: boolean;
  readonly layer: KnowledgeLayer;
  readonly wsdScore: number;
  readonly isCuratedOrDomain: boolean;
  readonly isGenericDictionary: boolean;
  readonly hasContextAlignment: boolean;
  readonly negatedTargets: readonly LexiconMatch[];
}

interface PreparedWsdContext {
  readonly roleTokens: ReadonlySet<string>;
  readonly actionExact: ReadonlySet<string>;
  readonly actionTokens: ReadonlySet<string>;
  readonly conceptExact: ReadonlySet<string>;
  readonly conceptTokens: ReadonlySet<string>;
  readonly preferredLayerIndex: ReadonlyMap<KnowledgeLayer, number>;
  readonly isActionableRole: boolean;
  readonly isDisplayOrContainerRole: boolean;
  readonly isNavigationRole: boolean;
  readonly hasOfferedActions: boolean;
  readonly maxSensesPerSpan?: number;
}

const EXACT_FULL_STRENGTH = 1;
const LEMMA_DISCOUNT = 0.9;
const GAPPED_DISCOUNT = 0.75;
const STRENGTH_PRECISION = 1000;
const SCORE_PRECISION = 1_000_000;
const DICTIONARY_NOISE_MARGIN = 0.35;

const LAYER_RANK: Readonly<Record<KnowledgeLayer, number>> = {
  l1_global: 0,
  l2_environment: 1,
  l2_5_workspace: 2,
  l3_task: 3
};

const EVIDENCE_GRADE_RANK: Readonly<Record<EvidenceGrade, number>> = {
  refuted: 0,
  needs_refinement: 1,
  linguistic_hypothesis: 2,
  hypothesis: 3,
  corroborated: 4,
  validated: 5,
  promoted: 6,
  observed_fact: 7
};

interface CachedPhrase {
  readonly tokens: readonly string[];
  readonly lemmas: readonly string[];
  readonly normalized: string;
  readonly isSynonym: boolean;
  spanTokens?: ReadonlySet<string>;
}

interface CachedEntryPhrases {
  readonly entry: ConceptLexiconEntry;
  readonly entryWeight: number;
  readonly sourceClass: {
    readonly isCuratedOrDomain: boolean;
    readonly isGenericDictionary: boolean;
  };
  readonly domainPrior: number;
  readonly evidenceScore: number;
  readonly normalizedConcept: string;
  readonly phrases: readonly CachedPhrase[];
  conceptTokens?: readonly string[];
  glossTokens?: readonly string[];
}

interface CachedPhraseHit {
  readonly cached: CachedEntryPhrases;
  readonly phrase: CachedPhrase;
}

interface TokenInvertedIndex {
  readonly byToken: ReadonlyMap<string, readonly CachedPhraseHit[]>;
  readonly byLemma: ReadonlyMap<string, readonly CachedPhraseHit[]>;
}

const entryPhraseCache = new WeakMap<ConceptLexiconEntry, CachedEntryPhrases>();
const invertedIndexCache = new WeakMap<readonly ConceptLexiconEntry[], TokenInvertedIndex>();
const EMPTY_MATCHES: readonly LexiconMatch[] = Object.freeze([]);

const ACTIONABLE_ROLE_TOKENS = new Set([
  "button", "action", "control", "trigger", "command", "menuitem",
  "submit", "operator", "tool", "activator", "switch", "toggle"
]);

const DISPLAY_ROLE_TOKENS = new Set([
  "label", "heading", "title", "status", "badge", "metric", "summary", "card",
  "item", "panel", "section", "container", "group", "dialog", "region", "field",
  "input", "textbox", "cell", "row", "column", "list", "option", "indicator", "banner"
]);

const NAVIGATION_ROLE_TOKENS = new Set(["navigation", "nav", "switch", "toggle", "breadcrumb", "stepper"]);

const IGNORED_IDENTIFIER_TOKENS = new Set([
  "l1", "l2", "l3", "lex", "wn", "oewn", "synset", "wordnet",
  "wiktionary", "gloss", "n", "v", "a", "r", "s"
]);

const CURATED_SOURCE_PATTERN = /\b(curated|workflow|domain|core|manual|taught|verified|pack)\b/iu;
const DICTIONARY_SOURCE_PATTERN = /\b(wordnet|wiktionary|dictionary|synset|conceptnet|omw|gloss)\b/iu;
const RAW_OEWN_SOURCE_PATTERN = /^oewn(?:$|[-_](?!curated))/iu;
const SYNSET_ID_OR_CONCEPT_PATTERN =
  /(?:^|[._-])(?:wn|oewn|synset|wordnet|wiktionary|gloss)(?:[._-]|$)|[._-][nvars][._-]\d{2,}$/iu;

function clampStrength(value: number): number {
  if (value <= 0) return 0;
  return value >= 1 ? 1 : Math.round(value * STRENGTH_PRECISION) / STRENGTH_PRECISION;
}

function roundScore(value: number): number {
  return Math.round(value * SCORE_PRECISION) / SCORE_PRECISION;
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function extractSemanticTokens(raw: string): string[] {
  const spaced = raw.replace(/([a-z0-9])([A-Z])/gu, "$1 $2").replace(/[._:/-]+/gu, " ");
  const analyzed = analyzeText(spaced);
  const out = new Set<string>();
  for (const token of analyzed.tokens) {
    if (token.length > 1 && !/^\d+$/u.test(token) && !IGNORED_IDENTIFIER_TOKENS.has(token)) out.add(token);
  }
  for (const lemma of analyzed.lemmas) {
    if (lemma.length > 1 && !/^\d+$/u.test(lemma) && !IGNORED_IDENTIFIER_TOKENS.has(lemma)) out.add(lemma);
  }
  return [...out];
}

function classifyEntrySource(entry: ConceptLexiconEntry): {
  readonly isCuratedOrDomain: boolean;
  readonly isGenericDictionary: boolean;
} {
  if (entry.layer !== "l1_global") {
    return { isCuratedOrDomain: true, isGenericDictionary: false };
  }
  const source = entry.source?.trim();
  if (source !== undefined && source.length > 0) {
    if (CURATED_SOURCE_PATTERN.test(source)) {
      return { isCuratedOrDomain: true, isGenericDictionary: false };
    }
    if (DICTIONARY_SOURCE_PATTERN.test(source) || RAW_OEWN_SOURCE_PATTERN.test(source)) {
      return { isCuratedOrDomain: false, isGenericDictionary: true };
    }
  }
  if (SYNSET_ID_OR_CONCEPT_PATTERN.test(entry.id) || SYNSET_ID_OR_CONCEPT_PATTERN.test(entry.concept)) {
    return { isCuratedOrDomain: false, isGenericDictionary: true };
  }
  return { isCuratedOrDomain: false, isGenericDictionary: false };
}

function prepareWsdContext(context: LexiconMatchContext | undefined): PreparedWsdContext {
  const roleTokens = new Set<string>();
  if (context?.role !== undefined) {
    for (const token of extractSemanticTokens(context.role)) {
      roleTokens.add(token);
    }
  }

  const actionExact = new Set<string>();
  const actionTokens = new Set<string>();
  for (const action of context?.offeredActions ?? []) {
    const normalized = action.trim().toLowerCase();
    if (normalized.length > 0) actionExact.add(normalized);
    for (const token of extractSemanticTokens(action)) {
      actionTokens.add(token);
    }
  }

  const conceptExact = new Set<string>();
  const conceptTokens = new Set<string>();
  for (const concept of context?.coOccurringConcepts ?? []) {
    const normalized = concept.trim().toLowerCase();
    if (normalized.length > 0) conceptExact.add(normalized);
    for (const token of extractSemanticTokens(concept)) {
      conceptTokens.add(token);
    }
  }

  const preferredLayerIndex = new Map<KnowledgeLayer, number>();
  context?.preferredLayers?.forEach((layer, index) => {
    if (!preferredLayerIndex.has(layer)) {
      preferredLayerIndex.set(layer, index);
    }
  });

  const isActionableRole = [...roleTokens].some((token) => ACTIONABLE_ROLE_TOKENS.has(token));
  const isDisplayOrContainerRole = [...roleTokens].some((token) => DISPLAY_ROLE_TOKENS.has(token));
  const isNavigationRole = [...roleTokens].some((token) => NAVIGATION_ROLE_TOKENS.has(token));
  const maxSensesPerSpan =
    context?.maxSensesPerSpan !== undefined && Number.isFinite(context.maxSensesPerSpan)
      ? Math.max(1, Math.floor(context.maxSensesPerSpan))
      : undefined;

  return {
    roleTokens,
    actionExact,
    actionTokens,
    conceptExact,
    conceptTokens,
    preferredLayerIndex,
    isActionableRole,
    isDisplayOrContainerRole,
    isNavigationRole,
    hasOfferedActions: actionExact.size > 0,
    ...(maxSensesPerSpan !== undefined ? { maxSensesPerSpan } : {})
  };
}

function findContiguousSpan(
  haystack: readonly string[],
  needle: readonly string[]
): number | undefined {
  if (needle.length === 0 || needle.length > haystack.length) return undefined;
  const lastStartIndex = haystack.length - needle.length;
  for (let start = 0; start <= lastStartIndex; start += 1) {
    let allMatched = true;
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[start + offset] !== needle[offset]) {
        allMatched = false;
        break;
      }
    }
    if (allMatched) return start;
  }
  return undefined;
}

/**
 * Finds a phrase where one intervening object token sits between the leading verb token
 * and the remaining phrase tokens (e.g., `"add mug to cart"` matching `"add to cart"`).
 */
function findSingleGapSpan(
  haystack: readonly string[],
  needle: readonly string[]
): number | undefined {
  if (needle.length <= 2 || needle.length + 1 > haystack.length) {
    return undefined;
  }
  const leadingToken = needle[0];
  const trailingTokens = needle.slice(1);
  const lastStartIndex = haystack.length - needle.length - 1;
  for (let start = 0; start <= lastStartIndex; start += 1) {
    if (haystack[start] !== leadingToken) continue;
    let tailMatched = true;
    for (let offset = 0; offset < trailingTokens.length; offset += 1) {
      if (haystack[start + 2 + offset] !== trailingTokens[offset]) {
        tailMatched = false;
        break;
      }
    }
    if (tailMatched) return start;
  }
  return undefined;
}

function matchPhrase(
  inputTokens: readonly string[],
  inputLemmas: readonly string[],
  phraseTokens: readonly string[],
  phraseLemmas: readonly string[]
): SpanMatch | undefined {
  const exactStart = findContiguousSpan(inputTokens, phraseTokens);
  if (exactStart !== undefined) {
    return { startIndex: exactStart, exactTokens: true, contiguous: true, phraseLength: phraseTokens.length };
  }
  const lemmaStart = findContiguousSpan(inputLemmas, phraseLemmas);
  if (lemmaStart !== undefined) {
    return { startIndex: lemmaStart, exactTokens: false, contiguous: true, phraseLength: phraseLemmas.length };
  }
  const gappedStart = findSingleGapSpan(inputLemmas, phraseLemmas);
  if (gappedStart !== undefined) {
    return { startIndex: gappedStart, exactTokens: false, contiguous: false, phraseLength: phraseLemmas.length };
  }
  return undefined;
}

function computeMatchStrength(span: SpanMatch, inputTokenCount: number, entryWeight: number): number {
  const coverage = span.phraseLength / inputTokenCount;
  const coverageFactor = span.phraseLength === inputTokenCount ? EXACT_FULL_STRENGTH : (1 + coverage) / 2;
  const modeFactor = !span.contiguous ? GAPPED_DISCOUNT : span.exactTokens ? EXACT_FULL_STRENGTH : LEMMA_DISCOUNT;
  return clampStrength(coverageFactor * modeFactor * entryWeight);
}

function computeSpecificityScore(span: SpanMatch, isSynonym: boolean): number {
  if (!span.contiguous) return isSynonym ? 0.48 : 0.55;
  if (span.phraseLength > 1) {
    const multiWordBonus = Math.min(0.4, (span.phraseLength - 1) * 0.15);
    return isSynonym
      ? (span.exactTokens ? 0.88 : 0.82) + multiWordBonus * 0.8
      : (span.exactTokens ? 1.0 : 0.94) + multiWordBonus;
  }
  if (!isSynonym) return span.exactTokens ? 0.85 : 0.75;
  return span.exactTokens ? 0.65 : 0.58;
}

function computeLayerScore(layer: KnowledgeLayer, prepared: PreparedWsdContext): number {
  let score = LAYER_RANK[layer] * 0.45;
  const preferredIdx = prepared.preferredLayerIndex.get(layer);
  if (preferredIdx !== undefined) {
    const total = Math.max(1, prepared.preferredLayerIndex.size);
    score += 1.4 + ((total - preferredIdx) / total) * 0.4;
  }
  return score;
}

function computeEvidenceScore(grade: EvidenceGrade): number {
  if (grade === "refuted") return -0.5;
  return EVIDENCE_GRADE_RANK[grade] * 0.05;
}

function computePosAlignment(
  partOfSpeech: LexiconPartOfSpeech | undefined,
  prepared: PreparedWsdContext
): number {
  if (partOfSpeech === undefined) return 0;
  let score = 0;

  if (prepared.isActionableRole) {
    if (partOfSpeech === "verb" || partOfSpeech === "phrase") score += 0.22;
    else if (partOfSpeech === "adjective" || partOfSpeech === "adverb") score -= 0.08;
  } else if (prepared.isDisplayOrContainerRole) {
    if (partOfSpeech === "noun" || partOfSpeech === "adjective" || partOfSpeech === "phrase") {
      score += 0.18;
    } else if (partOfSpeech === "verb" && !prepared.hasOfferedActions) {
      score -= 0.05;
    }
  } else if (prepared.isNavigationRole) {
    if (partOfSpeech === "verb" || partOfSpeech === "phrase" || partOfSpeech === "noun") {
      score += 0.14;
    } else if (partOfSpeech === "adjective" || partOfSpeech === "adverb") {
      score -= 0.06;
    }
  }

  if (prepared.hasOfferedActions && !prepared.isDisplayOrContainerRole) {
    if (partOfSpeech === "verb" || partOfSpeech === "phrase") score += 0.12;
  }

  return score;
}

function countDiscriminatingOverlap(
  candidateTokens: readonly string[],
  targetTokens: ReadonlySet<string>,
  spanTokens: ReadonlySet<string>
): number {
  let count = 0;
  for (const token of candidateTokens) {
    if (spanTokens.has(token)) continue;
    if (targetTokens.has(token)) count += 1;
  }
  return count;
}

function getCachedEntry(entry: ConceptLexiconEntry): CachedEntryPhrases {
  const existing = entryPhraseCache.get(entry);
  if (existing !== undefined) return existing;

  const sourceClass = classifyEntrySource(entry);
  const domainPrior = sourceClass.isCuratedOrDomain ? 0.45 : sourceClass.isGenericDictionary ? -0.25 : 0;
  const phrases: CachedPhrase[] = [];
  for (const form of entry.surfaceForms) {
    const analyzed = analyzeText(form);
    if (analyzed.tokens.length === 0) continue;
    phrases.push({ tokens: analyzed.tokens, lemmas: analyzed.lemmas, normalized: analyzed.normalized, isSynonym: false });
  }
  for (const synonym of entry.synonyms ?? []) {
    const analyzed = analyzeText(synonym);
    if (analyzed.tokens.length === 0) continue;
    phrases.push({ tokens: analyzed.tokens, lemmas: analyzed.lemmas, normalized: analyzed.normalized, isSynonym: true });
  }

  const cached: CachedEntryPhrases = {
    entry,
    entryWeight: entry.matchWeight ?? EXACT_FULL_STRENGTH,
    sourceClass,
    domainPrior,
    evidenceScore: computeEvidenceScore(entry.evidenceGrade),
    normalizedConcept: entry.concept.trim().toLowerCase(),
    phrases
  };
  entryPhraseCache.set(entry, cached);
  return cached;
}

function getOrComputeSpanTokens(phrase: CachedPhrase): ReadonlySet<string> {
  if (phrase.spanTokens === undefined) {
    phrase.spanTokens = new Set<string>([...phrase.tokens, ...phrase.lemmas]);
  }
  return phrase.spanTokens;
}

function getOrComputeConceptTokens(cached: CachedEntryPhrases): readonly string[] {
  if (cached.conceptTokens === undefined) {
    cached.conceptTokens = extractSemanticTokens(cached.entry.concept);
  }
  return cached.conceptTokens;
}

function getOrComputeGlossTokens(cached: CachedEntryPhrases): readonly string[] {
  if (cached.glossTokens === undefined) {
    const tokens = new Set<string>();
    for (const form of cached.entry.surfaceForms) {
      for (const token of extractSemanticTokens(form)) tokens.add(token);
    }
    for (const synonym of cached.entry.synonyms ?? []) {
      for (const token of extractSemanticTokens(synonym)) tokens.add(token);
    }
    cached.glossTokens = [...tokens];
  }
  return cached.glossTokens;
}

function pickRarestTerm(terms: readonly string[], freq: ReadonlyMap<string, number>): string {
  let best = terms[0] ?? "";
  let bestCount = freq.get(best) ?? 0;
  for (let i = 1; i < terms.length; i += 1) {
    const term = terms[i]!;
    const count = freq.get(term) ?? 0;
    if (count < bestCount) {
      best = term;
      bestCount = count;
    }
  }
  return best;
}

function pushHit(map: Map<string, CachedPhraseHit[]>, key: string, hit: CachedPhraseHit): void {
  const bucket = map.get(key);
  if (bucket !== undefined) bucket.push(hit);
  else map.set(key, [hit]);
}

function getInvertedIndex(lexicon: readonly ConceptLexiconEntry[]): TokenInvertedIndex {
  const cachedIndex = invertedIndexCache.get(lexicon);
  if (cachedIndex !== undefined) return cachedIndex;

  const entries: CachedEntryPhrases[] = new Array(lexicon.length);
  const tokenFreq = new Map<string, number>();
  const lemmaFreq = new Map<string, number>();
  for (let i = 0; i < lexicon.length; i += 1) {
    const cached = getCachedEntry(lexicon[i]!);
    entries[i] = cached;
    for (const phrase of cached.phrases) {
      for (const token of phrase.tokens) tokenFreq.set(token, (tokenFreq.get(token) ?? 0) + 1);
      for (const lemma of phrase.lemmas) lemmaFreq.set(lemma, (lemmaFreq.get(lemma) ?? 0) + 1);
    }
  }

  const byToken = new Map<string, CachedPhraseHit[]>();
  const byLemma = new Map<string, CachedPhraseHit[]>();
  for (const cached of entries) {
    for (const phrase of cached.phrases) {
      const hit: CachedPhraseHit = { cached, phrase };
      pushHit(byToken, pickRarestTerm(phrase.tokens, tokenFreq), hit);
      pushHit(byLemma, pickRarestTerm(phrase.lemmas, lemmaFreq), hit);
    }
  }

  const built: TokenInvertedIndex = { byToken, byLemma };
  invertedIndexCache.set(lexicon, built);
  return built;
}

function computeContextAlignment(
  cached: CachedEntryPhrases,
  phrase: CachedPhrase,
  prepared: PreparedWsdContext
): { readonly score: number; readonly aligned: boolean } {
  if (
    prepared.roleTokens.size === 0 &&
    prepared.actionExact.size === 0 &&
    prepared.conceptExact.size === 0
  ) {
    return { score: 0, aligned: false };
  }

  const spanTokens = getOrComputeSpanTokens(phrase);
  let score = 0;
  let strongMatch = false;

  if (prepared.conceptExact.has(cached.normalizedConcept) || prepared.actionExact.has(cached.normalizedConcept)) {
    score += 0.8;
    strongMatch = true;
  }

  const conceptTokens = getOrComputeConceptTokens(cached);
  const actionConceptOverlap = countDiscriminatingOverlap(conceptTokens, prepared.actionTokens, spanTokens);
  if (actionConceptOverlap > 0) {
    score += Math.min(0.7, actionConceptOverlap * 0.35);
    strongMatch = true;
  }

  const coConceptOverlap = countDiscriminatingOverlap(conceptTokens, prepared.conceptTokens, spanTokens);
  if (coConceptOverlap > 0) {
    score += Math.min(0.75, coConceptOverlap * 0.3);
    strongMatch = true;
  }

  const roleConceptOverlap = countDiscriminatingOverlap(conceptTokens, prepared.roleTokens, spanTokens);
  if (roleConceptOverlap > 0) {
    score += Math.min(0.45, roleConceptOverlap * 0.3);
    strongMatch = true;
  }

  const glossTokenList = getOrComputeGlossTokens(cached);
  const glossOverlapCount =
    countDiscriminatingOverlap(glossTokenList, prepared.actionTokens, spanTokens) +
    countDiscriminatingOverlap(glossTokenList, prepared.conceptTokens, spanTokens) +
    countDiscriminatingOverlap(glossTokenList, prepared.roleTokens, spanTokens);
  if (glossOverlapCount > 0) {
    score += Math.min(0.5, glossOverlapCount * 0.2);
    strongMatch = true;
  }

  score += computePosAlignment(cached.entry.partOfSpeech, prepared);
  return { score, aligned: strongMatch };
}

function compareCandidates(left: ScoredCandidate, right: ScoredCandidate): number {
  if (left.wsdScore !== right.wsdScore) {
    return right.wsdScore - left.wsdScore;
  }
  if (left.match.strength !== right.match.strength) {
    return right.match.strength - left.match.strength;
  }
  if (left.match.matchedPhrase.length !== right.match.matchedPhrase.length) {
    return right.match.matchedPhrase.length - left.match.matchedPhrase.length;
  }
  const conceptOrder = compareStrings(left.match.concept, right.match.concept);
  if (conceptOrder !== 0) return conceptOrder;
  const polarityOrder = compareStrings(left.match.polarity, right.match.polarity);
  if (polarityOrder !== 0) return polarityOrder;
  return compareStrings(left.match.entryId, right.match.entryId);
}

/**
 * Matches normalized text and lemmas against lexicon entries deterministically,
 * applying clause-scoped negation polarity flipping, declared `negatesConcepts`,
 * and optional context-aware word sense disambiguation (WSD) ranking and polysemy capping.
 */
export function matchLexicon(
  text: string,
  lexicon: readonly ConceptLexiconEntry[],
  context?: LexiconMatchContext,
  precomputedAnalyzed?: NormalizedText
): readonly LexiconMatch[] {
  if (lexicon.length === 0) {
    return EMPTY_MATCHES;
  }
  const analyzed = precomputedAnalyzed ?? analyzeText(text);
  if (analyzed.tokens.length === 0) {
    return EMPTY_MATCHES;
  }

  const index = getInvertedIndex(lexicon);
  let hasCandidateHit = false;
  for (let i = 0; i < analyzed.tokens.length; i += 1) {
    if (index.byToken.has(analyzed.tokens[i]!)) {
      hasCandidateHit = true;
      break;
    }
  }
  if (!hasCandidateHit) {
    for (let i = 0; i < analyzed.lemmas.length; i += 1) {
      if (index.byLemma.has(analyzed.lemmas[i]!)) {
        hasCandidateHit = true;
        break;
      }
    }
  }
  if (!hasCandidateHit) {
    return EMPTY_MATCHES;
  }

  const negatedIndices = findNegatedTokenIndices(text);
  const prepared = prepareWsdContext(context);
  const bestPrimaryByKey = new Map<string, ScoredCandidate>();

  const recordPrimary = (candidate: ScoredCandidate): void => {
    const key = `${candidate.match.concept}::${candidate.match.polarity}`;
    const existing = bestPrimaryByKey.get(key);
    if (existing === undefined || compareCandidates(candidate, existing) < 0) {
      bestPrimaryByKey.set(key, candidate);
    }
  };

  const evaluatePhrase = (cached: CachedEntryPhrases, phrase: CachedPhrase): void => {
    if (phrase.tokens.length > analyzed.tokens.length) return;
    const span = matchPhrase(analyzed.tokens, analyzed.lemmas, phrase.tokens, phrase.lemmas);
    if (span === undefined) return;

    const { entry } = cached;
    const externallyNegated = negatedIndices.has(span.startIndex);
    const effectivePolarity = externallyNegated ? flipPolarity(entry.polarity) : entry.polarity;
    const strength = computeMatchStrength(span, analyzed.tokens.length, cached.entryWeight);
    const specificityScore = computeSpecificityScore(span, phrase.isSynonym);
    const layerScore = computeLayerScore(entry.layer, prepared);
    const contextAlignment = computeContextAlignment(cached, phrase, prepared);
    const wsdScore = roundScore(
      strength + specificityScore + layerScore + cached.evidenceScore + cached.domainPrior + contextAlignment.score
    );

    const negatedTargets: LexiconMatch[] = [];
    if (entry.negatesConcepts !== undefined) {
      const impliedPolarity: Polarity = externallyNegated ? "positive" : "negative";
      for (const negatedConcept of entry.negatesConcepts) {
        negatedTargets.push({
          concept: negatedConcept,
          polarity: impliedPolarity,
          strength,
          matchedPhrase: phrase.normalized,
          entryId: entry.id
        });
      }
    }

    recordPrimary({
      match: {
        concept: entry.concept,
        polarity: effectivePolarity,
        strength,
        matchedPhrase: phrase.normalized,
        entryId: entry.id
      },
      spanStart: span.startIndex,
      spanLength: span.phraseLength,
      contiguous: span.contiguous,
      layer: entry.layer,
      wsdScore,
      isCuratedOrDomain: cached.sourceClass.isCuratedOrDomain,
      isGenericDictionary: cached.sourceClass.isGenericDictionary,
      hasContextAlignment: contextAlignment.aligned,
      negatedTargets
    });
  };

  const visitedPhrases = new Set<CachedPhrase>();
  const inputTokenSet = new Set(analyzed.tokens);
  for (const token of inputTokenSet) {
    const bucket = index.byToken.get(token);
    if (bucket === undefined) continue;
    for (const hit of bucket) {
      if (visitedPhrases.has(hit.phrase)) continue;
      visitedPhrases.add(hit.phrase);
      evaluatePhrase(hit.cached, hit.phrase);
    }
  }
  const inputLemmaSet = new Set(analyzed.lemmas);
  for (const lemma of inputLemmaSet) {
    const bucket = index.byLemma.get(lemma);
    if (bucket === undefined) continue;
    for (const hit of bucket) {
      if (visitedPhrases.has(hit.phrase)) continue;
      visitedPhrases.add(hit.phrase);
      evaluatePhrase(hit.cached, hit.phrase);
    }
  }

  // Group primary candidates by covered token span for deterministic per-span WSD pruning.
  const candidatesBySpan = new Map<string, ScoredCandidate[]>();
  for (const candidate of bestPrimaryByKey.values()) {
    const spanKey = `${String(candidate.spanStart)}:${String(candidate.spanLength)}`;
    const bucket = candidatesBySpan.get(spanKey);
    if (bucket !== undefined) bucket.push(candidate);
    else candidatesBySpan.set(spanKey, [candidate]);
  }

  const strongSpans: Array<{
    readonly start: number;
    readonly end: number;
    readonly length: number;
    readonly layer: KnowledgeLayer;
    readonly concept: string;
    readonly negatedConcepts: ReadonlySet<string>;
  }> = [];
  for (const bucket of candidatesBySpan.values()) {
    bucket.sort(compareCandidates);
    for (const candidate of bucket) {
      if (!candidate.contiguous || (!candidate.isCuratedOrDomain && !candidate.hasContextAlignment)) continue;
      strongSpans.push({
        start: candidate.spanStart,
        end: candidate.spanStart + candidate.spanLength,
        length: candidate.spanLength,
        layer: candidate.layer,
        concept: candidate.match.concept,
        negatedConcepts: new Set(candidate.negatedTargets.map((nt) => nt.concept))
      });
    }
  }

  const finalByKey = new Map<string, { readonly match: LexiconMatch; readonly wsdScore: number }>();
  const recordFinal = (match: LexiconMatch, wsdScore: number): void => {
    const key = `${match.concept}::${match.polarity}`;
    const existing = finalByKey.get(key);
    if (
      existing === undefined ||
      wsdScore > existing.wsdScore ||
      (wsdScore === existing.wsdScore &&
        (match.strength > existing.match.strength ||
          (match.strength === existing.match.strength &&
            compareStrings(match.entryId, existing.match.entryId) < 0)))
    ) {
      finalByKey.set(key, { match, wsdScore });
    }
  };

  for (const bucket of candidatesBySpan.values()) {
    const top = bucket[0];
    if (top === undefined) continue;
    const spanEnd = top.spanStart + top.spanLength;
    const isSubsumedBy = (candidate: ScoredCandidate | undefined, start: number, len: number): boolean =>
      strongSpans.some((enc) => {
        if (enc.length <= len || enc.start > start || enc.end < spanEnd) return false;
        if (candidate === undefined) return true;
        return (
          enc.layer === candidate.layer &&
          (enc.concept === candidate.match.concept ||
            enc.negatedConcepts.has(candidate.match.concept) ||
            candidate.negatedTargets.some((nt) => nt.concept === enc.concept))
        );
      });
    const subsumedByStrongerPhrase = isSubsumedBy(undefined, top.spanStart, top.spanLength);
    const topIsStrong = top.isCuratedOrDomain || top.hasContextAlignment;
    const applyDictionaryPruning = context !== undefined || bucket.length >= 4;

    let emittedForSpan = 0;
    for (const candidate of bucket) {
      if (prepared.maxSensesPerSpan !== undefined && emittedForSpan >= prepared.maxSensesPerSpan) break;
      if (isSubsumedBy(candidate, candidate.spanStart, candidate.spanLength)) continue;
      if (applyDictionaryPruning && candidate.isGenericDictionary && !candidate.hasContextAlignment) {
        if (subsumedByStrongerPhrase) continue;
        if (topIsStrong && top.wsdScore - candidate.wsdScore >= DICTIONARY_NOISE_MARGIN) continue;
      }
      emittedForSpan += 1;
      recordFinal(candidate.match, candidate.wsdScore);
      for (const negatedTarget of candidate.negatedTargets) recordFinal(negatedTarget, candidate.wsdScore);
    }
  }

  return [...finalByKey.values()]
    .sort((left, right) => {
      if (left.wsdScore !== right.wsdScore) return right.wsdScore - left.wsdScore;
      if (left.match.strength !== right.match.strength) return right.match.strength - left.match.strength;
      const conceptOrder = compareStrings(left.match.concept, right.match.concept);
      if (conceptOrder !== 0) return conceptOrder;
      const polarityOrder = compareStrings(left.match.polarity, right.match.polarity);
      if (polarityOrder !== 0) return polarityOrder;
      return compareStrings(left.match.entryId, right.match.entryId);
    })
    .map((entry) => entry.match);
}
