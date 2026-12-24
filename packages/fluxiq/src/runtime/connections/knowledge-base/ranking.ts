import type { EvidenceGrade, KnowledgeLayer } from "@fluxiq/contracts/connections";

const ORDER_BEFORE = -1;
const ORDER_AFTER = 1;
const ORDER_EQUAL = 0;

/** Canonical code-unit string comparator for deterministic ordering. */
export function compareCodeUnits(left: string, right: string): number {
  if (left < right) return ORDER_BEFORE;
  if (left > right) return ORDER_AFTER;
  return ORDER_EQUAL;
}

/** Layer ordering from universal global layer (0) up to ephemeral task layer (3). */
export const KNOWLEDGE_LAYER_RANK: Readonly<Record<KnowledgeLayer, number>> = {
  l1_global: 0,
  l2_environment: 1,
  l2_5_workspace: 2,
  l3_task: 3
};

/** Evidence grade priority ranking from refuted (0) up to observed_fact (7). */
export const EVIDENCE_GRADE_RANK: Readonly<Record<EvidenceGrade, number>> = {
  refuted: 0,
  needs_refinement: 1,
  linguistic_hypothesis: 2,
  hypothesis: 3,
  corroborated: 4,
  validated: 5,
  promoted: 6,
  observed_fact: 7
};

/** Returns numeric rank for a knowledge layer (higher means more specific / overrides lower). */
export function getLayerRank(layer: KnowledgeLayer): number {
  return KNOWLEDGE_LAYER_RANK[layer];
}

/** Returns numeric rank for an evidence grade (higher means stronger evidence). */
export function getEvidenceGradeRank(grade: EvidenceGrade): number {
  return EVIDENCE_GRADE_RANK[grade];
}
