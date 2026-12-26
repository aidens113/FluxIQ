import type {
  ConnectionRule,
  ScoreBreakdown,
  ScoreContribution
} from "@fluxiq/contracts/connections";
import { analyzeText } from "../grounding/index.ts";
import { getEvidenceGradeRank, getLayerRank } from "../knowledge-base/index.ts";
import type { WorkingMemoryNodeSnapshot } from "../working-memory/index.ts";
import type { ScoringContext } from "./types.ts";

/** Named version identifier for the deterministic multi-dimensional rule scoring formula. */
export const SCORE_FORMULA_VERSION = "fluxiq.connections.score.v1" as const;

const SCORE_PRECISION_FACTOR = 10_000;
const FRESHNESS_DECAY_SCALE_MS = 86_400_000;

const SOURCE_HINT_STOP_WORDS = new Set<string>([
  "the",
  "of",
  "a",
  "an",
  "in",
  "on",
  "for",
  "to",
  "with",
  "from",
  "table",
  "list",
  "section",
  "main",
  "item",
  "items",
  "record",
  "records",
  "row",
  "rows",
  "card",
  "cards",
  "result",
  "results"
]);

const SOURCE_HINT_NODE_ATTRS = [
  "label",
  "text",
  "heading",
  "title",
  "name",
  "description",
  "caption",
  "summary"
] as const;

/** Explicit, auditable weights for every scoring dimension emitted in `ScoreBreakdown`. */
export const SCORE_DIMENSION_WEIGHTS = Object.freeze({
  layer: 100,
  evidenceGrade: 25,
  support: 8,
  distinctContext: 10,
  specificity: 4,
  freshness: 5,
  linguisticMatch: 12,
  logicalCounterexample: -30,
  reliability: 12,
  sourceHintMatch: 40
});

const BETA_BERNOULLI_PRIOR = 0.5;

/** Computes the centered Laplace-smoothed Beta(1, 1) rule reliability posterior in `[-0.5, +0.5]`. */
export function computeBetaBernoulliReliability(
  supportCount: number,
  logicalCounterexampleCount: number
): { readonly posterior: number; readonly centered: number } {
  const successes = Math.max(0, supportCount);
  const failures = Math.max(0, logicalCounterexampleCount);
  const posterior = (successes + 1) / (successes + failures + 2);
  return {
    posterior: roundScore(posterior),
    centered: roundScore(posterior - BETA_BERNOULLI_PRIOR)
  };
}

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
  const reliability = computeBetaBernoulliReliability(
    provenance.supportCount,
    provenance.logicalCounterexampleCount
  );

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
    ),
    buildContribution(
      "reliability",
      reliability.centered,
      SCORE_DIMENSION_WEIGHTS.reliability,
      `betaBernoulli=${String(reliability.posterior)}; prior=0.5`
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

function extractSourceHintTerms(sourceHint: string): readonly (readonly [string, string])[] {
  const analyzed = analyzeText(sourceHint);
  const seen = new Set<string>();
  const terms: (readonly [string, string])[] = [];
  for (let idx = 0; idx < analyzed.tokens.length; idx += 1) {
    const token = analyzed.tokens[idx];
    if (token === undefined) continue;
    const lemma = analyzed.lemmas[idx] ?? token;
    if (SOURCE_HINT_STOP_WORDS.has(token) || SOURCE_HINT_STOP_WORDS.has(lemma)) continue;
    if (seen.has(lemma)) continue;
    seen.add(lemma);
    terms.push([token, lemma]);
  }
  return terms;
}

function collectTargetNodeHintTokens(
  targetNode: WorkingMemoryNodeSnapshot | undefined
): ReadonlySet<string> {
  const tokens = new Set<string>();
  if (targetNode === undefined) return tokens;
  for (const attr of SOURCE_HINT_NODE_ATTRS) {
    const raw = targetNode.attributes[attr];
    if (typeof raw !== "string" || raw.trim().length === 0) continue;
    const analyzed = analyzeText(raw);
    for (const token of analyzed.tokens) {
      if (token.length > 0) tokens.add(token);
    }
    for (const lemma of analyzed.lemmas) {
      if (lemma.length > 0) tokens.add(lemma);
    }
  }
  return tokens;
}

/**
 * Adds a deterministic, domain-neutral `sourceHintMatch` contribution to a candidate's
 * `ScoreBreakdown` when a data-returning action targets a node under a non-empty `sourceHint`.
 */
export function applySourceHintScoreAdjustment(
  scoreBreakdown: ScoreBreakdown,
  sourceHint: string | undefined,
  targetNode: WorkingMemoryNodeSnapshot | undefined
): ScoreBreakdown {
  if (sourceHint === undefined || sourceHint.trim().length === 0) return scoreBreakdown;
  const hintTerms = extractSourceHintTerms(sourceHint);
  if (hintTerms.length === 0) return scoreBreakdown;

  const nodeTokens = collectTargetNodeHintTokens(targetNode);
  let matched = 0;
  for (const [token, lemma] of hintTerms) {
    if (nodeTokens.has(token) || nodeTokens.has(lemma)) matched += 1;
  }

  const ratio = matched / hintTerms.length;
  const contribution = buildContribution(
    "sourceHintMatch",
    ratio,
    SCORE_DIMENSION_WEIGHTS.sourceHintMatch,
    `matched=${String(matched)}/${String(hintTerms.length)}`
  );
  const contributions = [...scoreBreakdown.contributions, contribution];
  const totalScore = roundScore(
    contributions.reduce((accumulator, item) => accumulator + item.contribution, 0)
  );
  return {
    ...scoreBreakdown,
    totalScore,
    contributions
  };
}

const SOFT_TARGET_SCALE = 0.25;
const SOFT_TARGET_CAP = 20;
const SOFT_COLLECTION_SCALE = 0.1;
const SOFT_COLLECTION_CAP = 10;

/** Bounded non-negative soft preference bonus derived from `scoreCandidateTargetMatch` (max +20, strictly below evidenceGrade=25 and logicalCounterexample=-30). */
export function computeSoftTargetBonus(rawTargetScore: number): number {
  if (rawTargetScore <= 0) return 0;
  return roundScore(Math.min(SOFT_TARGET_CAP, rawTargetScore * SOFT_TARGET_SCALE));
}

/** Bounded symmetric soft preference bonus derived from `scoreCandidateDataCollection` (span [-10, +10], strictly below evidenceGrade=25 and logicalCounterexample=-30). */
export function computeSoftCollectionBonus(rawCollectionScore: number): number {
  return roundScore(Math.max(-SOFT_COLLECTION_CAP, Math.min(SOFT_COLLECTION_CAP, rawCollectionScore * SOFT_COLLECTION_SCALE)));
}

/**
 * Deterministic comparator combining each candidate's `totalScore` with a bounded soft
 * bonus; breaks exact effective-score ties with the raw target/collection score.
 */
export function compareCandidatesWithSoftBonus(
  leftTotal: number,
  leftRawBonus: number,
  leftSoftBonus: number,
  rightTotal: number,
  rightRawBonus: number,
  rightSoftBonus: number
): number {
  if (leftRawBonus === rightRawBonus) return 0;
  const effectiveLeft = roundScore(leftTotal + leftSoftBonus);
  const effectiveRight = roundScore(rightTotal + rightSoftBonus);
  if (effectiveLeft !== effectiveRight) return effectiveRight - effectiveLeft;
  return rightRawBonus - leftRawBonus;
}
