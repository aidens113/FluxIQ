import type {
  ConceptLexiconEntry,
  FactTerm,
  SymbolicObservation
} from "@fluxiq/contracts/connections";
import { matchLexicon } from "./lexicon-match.ts";
import { analyzeText } from "./normalize.ts";
import { extractTypedValues } from "./values.ts";

export interface GroundAttributeTextInput {
  readonly nodeId: string;
  readonly attribute: string;
  readonly text: string;
  readonly lexicon: readonly ConceptLexiconEntry[];
  readonly stepIndex?: number;
  readonly observedAtMs?: number;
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
 * `parsed_date`, and `phrase_concept`.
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

  const values = extractTypedValues(text);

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

  const lexiconMatches = matchLexicon(text, lexicon);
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
  });

  return observations;
}
