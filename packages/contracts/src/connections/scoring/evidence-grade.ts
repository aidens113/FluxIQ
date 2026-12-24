import { z } from "zod";

export const EVIDENCE_GRADES = [
  "observed_fact",
  "promoted",
  "validated",
  "corroborated",
  "hypothesis",
  "linguistic_hypothesis",
  "needs_refinement",
  "refuted"
] as const;

export const evidenceGradeSchema = z.enum(EVIDENCE_GRADES);

export type EvidenceGrade = z.infer<typeof evidenceGradeSchema>;
