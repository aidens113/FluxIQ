import type { EvidenceGrade } from "./evidence-grade.ts";

/** Maps the symbolic evidence grade to an ordinal edge-confidence score (not a probability). */
export function evidenceConfidenceScore(evidenceGrade: EvidenceGrade): number {
  switch (evidenceGrade) {
    case "observed_fact": return 1;
    case "corroborated": return 0.9;
    case "validated": return 0.8;
    case "promoted": return 0.7;
    case "hypothesis": return 0.5;
    case "linguistic_hypothesis": return 0.4;
    case "needs_refinement": return 0.2;
    case "refuted": return 0;
  }
}
