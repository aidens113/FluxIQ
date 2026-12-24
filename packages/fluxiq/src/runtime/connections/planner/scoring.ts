import type {
  ConnectionRule,
  ScoreBreakdown,
  ScoreContribution
} from "@fluxiq/contracts/connections";
import { getEvidenceGradeRank, getLayerRank } from "../knowledge-base/index.ts";
import type { ScoringContext } from "./types.ts";

/** Named version identifier for the deterministic multi-dimensional rule scoring formula. */
export const SCORE_FORMULA_VERSION = "fluxiq.connections.score.v1" as const;

const SCORE_PRECISION_FACTOR = 10_000;
const FRESHNESS_DECAY_SCALE_MS = 86_400_000;

/** Explicit, auditable weights for every scoring dimension emitted in `ScoreBreakdown`. */
export const SCORE_DIMENSION_WEIGHTS = Object.freeze({
  layer: 100,
  evidenceGrade: 25,
  support: 8,
  distinctContext: 10,
  specificity: 4,
  freshness: 5,
  linguisticMatch: 12,
  logicalCounterexample: -30
});

function roundScore(value: number): number {
  return Math.round(value * SCORE_PRECISION_FACTOR) / SCORE_PRECISION_FACTOR;
}

function clampUnit(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function computeFreshnessFactor(recencyMs: number, nowMs: number | undefined): number {
  if (recencyMs <= 0) return 0;
  if (nowMs === undefined || nowMs <= recencyMs) return 1;
  const ageMs = nowMs - recencyMs;
  return roundScore(1 / (1 + ageMs / FRESHNESS_DECAY_SCALE_MS));
}

function buildContribution(
  dimension: string,
  rawValue: number,
  weight: number,
  note?: string
): ScoreContribution {
  const normalizedRaw = roundScore(rawValue);
  const contribution = roundScore(normalizedRaw * weight);
  return {
    dimension,
    rawValue: normalizedRaw,
    weight,
    contribution,
    ...(note !== undefined ? { note } : {})
  };
}

/**
 * Computes a transparent, deterministic multi-dimensional `ScoreBreakdown` for any rule.
 * Every dimension, raw input, weight, and exact contribution is emitted for proof-tree inspection.
 */
export function scoreCandidateRule(
  rule: ConnectionRule,
  context: ScoringContext = {}
): ScoreBreakdown {
  const { provenance } = rule;
  const layerRank = getLayerRank(rule.layer);
  const gradeRank = getEvidenceGradeRank(rule.evidenceGrade);
  const supportRaw = Math.log2(1 + provenance.supportCount);
  const contextRaw = Math.log2(1 + provenance.distinctContextCount);
  const specificityRaw = provenance.specificity + (context.specificityBonus ?? 0);
  const freshnessRaw = computeFreshnessFactor(provenance.recencyMs, context.nowMs);
  const linguisticRaw = clampUnit(
    context.linguisticMatchStrength ?? provenance.linguisticMatchStrength
  );
  const counterexampleRaw = provenance.logicalCounterexampleCount;

  const contributions: ScoreContribution[] = [
    buildContribution("layer", layerRank, SCORE_DIMENSION_WEIGHTS.layer, `layer=${rule.layer}`),
    buildContribution(
      "evidenceGrade",
      gradeRank,
      SCORE_DIMENSION_WEIGHTS.evidenceGrade,
      `grade=${rule.evidenceGrade}`
    ),
    buildContribution(
      "supportCount",
      supportRaw,
      SCORE_DIMENSION_WEIGHTS.support,
      `log2(1 + ${String(provenance.supportCount)})`
    ),
    buildContribution(
      "distinctContextCount",
      contextRaw,
      SCORE_DIMENSION_WEIGHTS.distinctContext,
      `log2(1 + ${String(provenance.distinctContextCount)})`
    ),
    buildContribution(
      "specificity",
      specificityRaw,
      SCORE_DIMENSION_WEIGHTS.specificity,
      `boundClauses=${String(specificityRaw)}`
    ),
    buildContribution(
      "recencyMs",
      freshnessRaw,
      SCORE_DIMENSION_WEIGHTS.freshness,
      `recencyMs=${String(provenance.recencyMs)}`
    ),
    buildContribution(
      "linguisticMatchStrength",
      linguisticRaw,
      SCORE_DIMENSION_WEIGHTS.linguisticMatch,
      `strength=${String(roundScore(linguisticRaw))}`
    ),
    buildContribution(
      "logicalCounterexampleCount",
      counterexampleRaw,
      SCORE_DIMENSION_WEIGHTS.logicalCounterexample,
      `logicalCounterexamples=${String(counterexampleRaw)}; envFaultsIgnored=${String(provenance.environmentFaultCount)}`
    )
  ];

  const totalScore = roundScore(
    contributions.reduce((accumulator, item) => accumulator + item.contribution, 0)
  );

  return {
    formulaVersion: SCORE_FORMULA_VERSION,
    layer: rule.layer,
    evidenceGrade: rule.evidenceGrade,
    totalScore,
    tieBreakerId: context.tieBreakerId ?? rule.id,
    contributions,
    provenance
  };
}
