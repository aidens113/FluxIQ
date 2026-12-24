import { z } from "zod";
import { factAtomSchema, factTermSchema } from "../facts/index.ts";
import { evidenceGradeSchema, knowledgeLayerSchema, ruleProvenanceSchema } from "../scoring/index.ts";
import { conditionClauseSchema } from "./condition.ts";
import { transitionActionSpecSchema } from "./transition-rule.ts";

export const methodStepSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("subgoal"),
      goal: factAtomSchema,
      bindings: z.record(z.string().min(1), factTermSchema).optional()
    })
    .strict(),
  z
    .object({
      kind: z.literal("action"),
      action: transitionActionSpecSchema,
      ruleId: z.string().min(1).optional()
    })
    .strict()
]);

export type MethodStep = z.infer<typeof methodStepSchema>;

export const methodLineageSchema = z
  .object({
    derivedFromRules: z.array(z.string().min(1)),
    derivedFromObservationIds: z.array(z.string().min(1)),
    compiledFlowId: z.string().min(1).optional(),
    createdAtMs: z.number().nonnegative().optional()
  })
  .strict();

export type MethodLineage = z.infer<typeof methodLineageSchema>;

/** Hierarchical task decomposition or learned chunk with expandable derivation lineage. */
export const methodRuleSchema = z
  .object({
    kind: z.literal("method"),
    id: z.string().min(1),
    name: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
    layer: knowledgeLayerSchema,
    evidenceGrade: evidenceGradeSchema,
    provenance: ruleProvenanceSchema,
    goal: factAtomSchema,
    when: z.array(conditionClauseSchema),
    steps: z.array(methodStepSchema).min(1),
    verify: z.array(conditionClauseSchema),
    lineage: methodLineageSchema,
    enabled: z.boolean().optional()
  })
  .strict();

export type MethodRule = z.infer<typeof methodRuleSchema>;
