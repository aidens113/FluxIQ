import type {
  ConceptLexiconEntry,
  FactTerm,
  SymbolicObservation
} from "@fluxiq/contracts/connections";
import { matchLexicon, type LexiconMatchContext } from "./lexicon-match.ts";
import { analyzeText } from "./normalize.ts";
import { extractTypedValues } from "./values.ts";

export interface GroundAttributeTextInput {
  readonly nodeId: string;
  readonly attribute: string;
  readonly text: string;
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stepIndex?: number;
  readonly observedAtMs?: number;
  readonly wsdContext?: LexiconMatchContext | undefined;
  readonly maxSemanticChars?: number;
}

const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/u;
const currencyCodeCache = new WeakMap<readonly ConceptLexiconEntry[], readonly string[]>();

/** Extracts and caches 3-letter ISO currency codes declared as `symbol` entries in a lexicon. */
export function extractCurrencyCodes(
  lexicon: readonly ConceptLexiconEntry[]
): readonly string[] {
  const cached = currencyCodeCache.get(lexicon);
  if (cached !== undefined) {
    return cached;
  }
  const codes: string[] = [];
  for (const entry of lexicon) {
    if (entry.partOfSpeech === "symbol" && CURRENCY_CODE_PATTERN.test(entry.concept)) {
      codes.push(entry.concept);
    }
  }
  const frozen = Object.freeze(codes);
  currencyCodeCache.set(lexicon, frozen);
  return frozen;
}

function nodeIdTerm(nodeId: string): FactTerm {
  return { kind: "nodeId", nodeId };
}

function literalTerm(value: string | number | boolean | null): FactTerm {
  return { kind: "literal", value };
}

function observationId(
  stepIndex: number,
  nodeId: string,
  attribute: string,
  predicate: string,
  index: number
): string {
  return `obs:${stepIndex}:${nodeId}:${attribute}:${predicate}:${index}`;
}

/**
 * Grounds a single node attribute string into deterministic typed symbolic observations:
 * `text_tokens`, `parsed_currency`, `parsed_rating`, `parsed_percent`, `parsed_count`,
 * `parsed_metric`, `parsed_abbreviated_number`, `parsed_duration`, `parsed_relative_time`,
 * `parsed_date`, `parsed_datetime`, `parsed_file_extension`, `parsed_country`, `parsed_region`, and `phrase_concept`.
 * Accepts optional `wsdContext` so both `driver.ts` and `session.ts` share WSD disambiguation.
 */
export function groundAttributeText(input: GroundAttributeTextInput): SymbolicObservation[] {
  const { nodeId, attribute, text, lexicon } = input;
  const stepIndex = input.stepIndex ?? 0;
  const observedAtMs = input.observedAtMs ?? 0;

  const analyzed = analyzeText(text);
  if (analyzed.tokens.length === 0) {
    return [];
  }

  const observations: SymbolicObservation[] = [];
  const targetNode = nodeIdTerm(nodeId);

  observations.push({
    id: observationId(stepIndex, nodeId, attribute, "text_tokens", 0),
    predicate: "text_tokens",
    args: [
      targetNode,
      literalTerm(attribute),
      literalTerm(analyzed.normalized),
      literalTerm(analyzed.lemmas.join(" "))
    ],
    truth: "true",
    stepIndex,
    observedAtMs,
    nodeId,
    evidenceGrade: "observed_fact",
    source: "grounder:normalize"
  });

  const trimmed = text.trim();
  const semanticText =
    input.maxSemanticChars !== undefined &&
    input.maxSemanticChars > 0 &&
    trimmed.length > input.maxSemanticChars
      ? trimmed.slice(0, input.maxSemanticChars)
      : text;

  const currencyCodes = extractCurrencyCodes(lexicon);
  const values = extractTypedValues(semanticText, { currencyCodes });

  values.currencies.forEach((currency, index) => {
    observations.push({
      id: observationId(stepIndex, nodeId, attribute, "parsed_currency", index),
      predicate: "parsed_currency",
      args: [targetNode, literalTerm(currency.amount), literalTerm(currency.currency)],
      truth: "true",
      stepIndex,
      observedAtMs,
      nodeId,
      evidenceGrade: "observed_fact",
      source: "grounder:values"
    });
  });

  values.ratings.forEach((rating, index) => {
    observations.push({
      id: observationId(stepIndex, nodeId, attribute, "parsed_rating", index),
      predicate: "parsed_rating",
      args: [targetNode, literalTerm(rating.value), literalTerm(rating.scale)],
      truth: "true",
      stepIndex,
      observedAtMs,
      nodeId,
      evidenceGrade: "observed_fact",
      source: "grounder:values"
    });
  });

  values.percents.forEach((percent, index) => {
    observations.push({
      id: observationId(stepIndex, nodeId, attribute, "parsed_percent", index),
      predicate: "parsed_percent",
      args: [targetNode, literalTerm(percent.value)],
      truth: "true",
      stepIndex,
      observedAtMs,
      nodeId,
      evidenceGrade: "observed_fact",
      source: "grounder:values"
    });
  });

  values.counts.forEach((count, index) => {
    observations.push({
      id: observationId(stepIndex, nodeId, attribute, "parsed_count", index),
      predicate: "parsed_count",
      args: [targetNode, literalTerm(count.value), literalTerm(count.unit)],
      truth: "true",
      stepIndex,
      observedAtMs,
      nodeId,
      evidenceGrade: "observed_fact",
      source: "grounder:values"
    });
  });

  values.metrics.forEach((metric, index) => {
    observations.push({
      id: observationId(stepIndex, nodeId, attribute, "parsed_metric", index),
      predicate: "parsed_metric",
      args: [targetNode, literalTerm(metric.value), literalTerm(metric.unit)],
      truth: "true",
      stepIndex,
      observedAtMs,
      nodeId,
      evidenceGrade: "observed_fact",
      source: "grounder:values"
    });
  });

  values.abbreviatedNumbers.forEach((abbr, index) => {
    observations.push({
      id: observationId(stepIndex, nodeId, attribute, "parsed_abbreviated_number", index),
      predicate: "parsed_abbreviated_number",
      args: [targetNode, literalTerm(abbr.value), literalTerm(abbr.suffix)],
      truth: "true",
      stepIndex,
      observedAtMs,
      nodeId,
      evidenceGrade: "observed_fact",
      source: "grounder:values"
    });
  });

  values.durations.forEach((duration, index) => {
    observations.push({
      id: observationId(stepIndex, nodeId, attribute, "parsed_duration", index),
      predicate: "parsed_duration",
      args: [targetNode, literalTerm(duration.seconds)],
      truth: "true",
      stepIndex,
      observedAtMs,
      nodeId,
      evidenceGrade: "observed_fact",
      source: "grounder:values"
    });
  });

  values.relativeTimes.forEach((rel, index) => {
    observations.push({
      id: observationId(stepIndex, nodeId, attribute, "parsed_relative_time", index),
      predicate: "parsed_relative_time",
      args: [targetNode, literalTerm(rel.deltaSeconds)],
      truth: "true",
      stepIndex,
      observedAtMs,
      nodeId,
      evidenceGrade: "observed_fact",
      source: "grounder:values"
    });
  });

  values.dates.forEach((date, index) => {
    observations.push({
      id: observationId(stepIndex, nodeId, attribute, "parsed_date", index),
      predicate: "parsed_date",
      args: [targetNode, literalTerm(date.isoDate)],
      truth: "true",
      stepIndex,
      observedAtMs,
      nodeId,
      evidenceGrade: "observed_fact",
      source: "grounder:values"
    });
  });

  values.dateTimes.forEach((dateTime, index) => {
    observations.push({
      id: observationId(stepIndex, nodeId, attribute, "parsed_datetime", index),
      predicate: "parsed_datetime",
      args: [targetNode, literalTerm(dateTime.isoDateTime)],
      truth: "true",
      stepIndex,
      observedAtMs,
      nodeId,
      evidenceGrade: "observed_fact",
      source: "grounder:values"
    });
  });

  values.fileExtensions.forEach((file, index) => {
    observations.push({
      id: observationId(stepIndex, nodeId, attribute, "parsed_file_extension", index),
      predicate: "parsed_file_extension",
      args: [targetNode, literalTerm(file.extension)],
      truth: "true",
      stepIndex,
      observedAtMs,
      nodeId,
      evidenceGrade: "observed_fact",
      source: "grounder:values"
    });
  });

  const lexiconMatches =
    lexicon.length === 0
      ? []
      : matchLexicon(
          semanticText,
          lexicon,
          input.wsdContext,
          semanticText === text ? analyzed : undefined
        );
  lexiconMatches.forEach((match, index) => {
    observations.push({
      id: observationId(stepIndex, nodeId, attribute, "phrase_concept", index),
      predicate: "phrase_concept",
      args: [targetNode, literalTerm(match.concept), literalTerm(match.polarity)],
      truth: "true",
      stepIndex,
      observedAtMs,
      nodeId,
      evidenceGrade: "linguistic_hypothesis",
      matchStrength: match.strength,
      source: `grounder:lexicon:${match.entryId}`
    });
    if (match.concept.startsWith("country_")) {
      observations.push({
        id: observationId(stepIndex, nodeId, attribute, "parsed_country", index),
        predicate: "parsed_country",
        args: [targetNode, literalTerm(match.concept)],
        truth: "true",
        stepIndex,
        observedAtMs,
        nodeId,
        evidenceGrade: "observed_fact",
        source: `grounder:country:${match.entryId}`
      });
    } else if (match.concept.startsWith("region_")) {
      observations.push({
        id: observationId(stepIndex, nodeId, attribute, "parsed_region", index),
        predicate: "parsed_region",
        args: [targetNode, literalTerm(match.concept)],
        truth: "true",
        stepIndex,
        observedAtMs,
        nodeId,
        evidenceGrade: "observed_fact",
        source: `grounder:region:${match.entryId}`
      });
    }
  });

  return observations;
}
