import type { ConceptLexiconEntry, Polarity } from "@fluxiq/contracts/connections";
import { findNegatedTokenIndices, flipPolarity } from "./negation.ts";
import { analyzeText } from "./normalize.ts";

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

const EXACT_FULL_STRENGTH = 1;
const LEMMA_DISCOUNT = 0.9;
const GAPPED_DISCOUNT = 0.75;
const STRENGTH_PRECISION = 1000;

function clampStrength(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return Math.round(value * STRENGTH_PRECISION) / STRENGTH_PRECISION;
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
    return {
      startIndex: exactStart,
      exactTokens: true,
      contiguous: true,
      phraseLength: phraseTokens.length
    };
  }

  const lemmaStart = findContiguousSpan(inputLemmas, phraseLemmas);
  if (lemmaStart !== undefined) {
    return {
      startIndex: lemmaStart,
      exactTokens: false,
      contiguous: true,
      phraseLength: phraseLemmas.length
    };
  }

  const gappedStart = findSingleGapSpan(inputLemmas, phraseLemmas);
  if (gappedStart !== undefined) {
    return {
      startIndex: gappedStart,
      exactTokens: false,
      contiguous: false,
      phraseLength: phraseLemmas.length
    };
  }

  return undefined;
}

function computeMatchStrength(
  span: SpanMatch,
  inputTokenCount: number,
  entryWeight: number
): number {
  const coverage = span.phraseLength / inputTokenCount;
  const coverageFactor =
    span.phraseLength === inputTokenCount ? EXACT_FULL_STRENGTH : (1 + coverage) / 2;
  const modeFactor = !span.contiguous
    ? GAPPED_DISCOUNT
    : span.exactTokens
      ? EXACT_FULL_STRENGTH
      : LEMMA_DISCOUNT;
  return clampStrength(coverageFactor * modeFactor * entryWeight);
}

function compareStrings(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function isBetterCandidate(candidate: LexiconMatch, current: LexiconMatch): boolean {
  if (candidate.strength !== current.strength) {
    return candidate.strength > current.strength;
  }
  if (candidate.matchedPhrase.length !== current.matchedPhrase.length) {
    return candidate.matchedPhrase.length > current.matchedPhrase.length;
  }
  return compareStrings(candidate.entryId, current.entryId) < 0;
}

/**
 * Matches normalized text and lemmas against lexicon entries deterministically,
 * applying clause-scoped negation polarity flipping and declared `negatesConcepts`.
 */
export function matchLexicon(
  text: string,
  lexicon: readonly ConceptLexiconEntry[]
): readonly LexiconMatch[] {
  const analyzed = analyzeText(text);
  if (analyzed.tokens.length === 0 || lexicon.length === 0) {
    return [];
  }

  const negatedIndices = findNegatedTokenIndices(text);
  const bestByKey = new Map<string, LexiconMatch>();

  const recordCandidate = (candidate: LexiconMatch): void => {
    const key = `${candidate.concept}::${candidate.polarity}`;
    const existing = bestByKey.get(key);
    if (existing === undefined || isBetterCandidate(candidate, existing)) {
      bestByKey.set(key, candidate);
    }
  };

  for (const entry of lexicon) {
    const entryWeight = entry.matchWeight ?? EXACT_FULL_STRENGTH;
    const phrases =
      entry.synonyms !== undefined && entry.synonyms.length > 0
        ? [...entry.surfaceForms, ...entry.synonyms]
        : entry.surfaceForms;

    for (const phrase of phrases) {
      const analyzedPhrase = analyzeText(phrase);
      if (analyzedPhrase.tokens.length === 0) continue;

      const span = matchPhrase(
        analyzed.tokens,
        analyzed.lemmas,
        analyzedPhrase.tokens,
        analyzedPhrase.lemmas
      );
      if (span === undefined) continue;

      const externallyNegated = negatedIndices.has(span.startIndex);
      const effectivePolarity = externallyNegated
        ? flipPolarity(entry.polarity)
        : entry.polarity;
      const strength = computeMatchStrength(span, analyzed.tokens.length, entryWeight);

      recordCandidate({
        concept: entry.concept,
        polarity: effectivePolarity,
        strength,
        matchedPhrase: analyzedPhrase.normalized,
        entryId: entry.id
      });

      if (entry.negatesConcepts !== undefined) {
        const impliedPolarity: Polarity = externallyNegated ? "positive" : "negative";
        for (const negatedConcept of entry.negatesConcepts) {
          recordCandidate({
            concept: negatedConcept,
            polarity: impliedPolarity,
            strength,
            matchedPhrase: analyzedPhrase.normalized,
            entryId: entry.id
          });
        }
      }
    }
  }

  return [...bestByKey.values()].sort((left, right) => {
    if (left.strength !== right.strength) return right.strength - left.strength;
    const conceptOrder = compareStrings(left.concept, right.concept);
    if (conceptOrder !== 0) return conceptOrder;
    const polarityOrder = compareStrings(left.polarity, right.polarity);
    if (polarityOrder !== 0) return polarityOrder;
    return compareStrings(left.entryId, right.entryId);
  });
}
