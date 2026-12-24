import { z } from "zod";
import { evidenceGradeSchema } from "./evidence-grade.ts";
import { knowledgeLayerSchema } from "./knowledge-layer.ts";
import { ruleProvenanceSchema } from "./rule-provenance.ts";

export const scoreContributionSchema = z
  .object({
    dimension: z.string().min(1),
    rawValue: z.number().finite(),
    weight: z.number().finite(),
    contribution: z.number().finite(),
    note: z.string().min(1).optional()
  })
  .strict();

export type ScoreContribution = z.infer<typeof scoreContributionSchema>;

export const scoreBreakdownSchema = z
  .object({
    formulaVersion: z.string().min(1),
    layer: knowledgeLayerSchema,
    evidenceGrade: evidenceGradeSchema,
    totalScore: z.number().finite(),
    tieBreakerId: z.string().min(1),
    contributions: z.array(scoreContributionSchema),
    provenance: ruleProvenanceSchema
  })
  .strict();

export type ScoreBreakdown = z.infer<typeof scoreBreakdownSchema>;
