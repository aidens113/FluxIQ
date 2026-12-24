import { z } from "zod";
import { factAtomSchema } from "../facts/index.ts";
import { evidenceGradeSchema, knowledgeLayerSchema, ruleProvenanceSchema } from "../scoring/index.ts";
import { truthValueSchema } from "../truth/index.ts";
import { conditionClauseSchema } from "./condition.ts";

/** Stratified, acyclic forward-chaining rule asserting a derived fact. */
export const factRuleSchema = z
  .object({
    kind: z.literal("fact"),
    id: z.string().min(1),
    name: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
    stratum: z.number().int().nonnegative(),
    layer: knowledgeLayerSchema,
    evidenceGrade: evidenceGradeSchema,
    provenance: ruleProvenanceSchema,
    when: z.array(conditionClauseSchema),
    assert: factAtomSchema,
    assertTruth: truthValueSchema.optional(),
    enabled: z.boolean().optional()
  })
  .strict();

export type FactRule = z.infer<typeof factRuleSchema>;
