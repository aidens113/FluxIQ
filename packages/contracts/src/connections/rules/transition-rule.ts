import { z } from "zod";
import { factAtomSchema, factTermSchema } from "../facts/index.ts";
import { evidenceGradeSchema, knowledgeLayerSchema, ruleProvenanceSchema } from "../scoring/index.ts";
import { truthValueSchema } from "../truth/index.ts";
import { actionSafetyLevelSchema, conditionClauseSchema } from "./condition.ts";

export const transitionActionSpecSchema = z
  .object({
    action: z.string().min(1),
    target: factTermSchema.optional(),
    params: z.record(z.string().min(1), factTermSchema).optional()
  })
  .strict();

export type TransitionActionSpec = z.infer<typeof transitionActionSpecSchema>;

export const transitionExpectationSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("fact"),
      atom: factAtomSchema,
      truth: truthValueSchema.optional()
    })
    .strict(),
  z
    .object({
      kind: z.literal("node_added"),
      nodeVar: z.string().min(1).optional(),
      nodePattern: factAtomSchema.optional()
    })
    .strict(),
  z
    .object({
      kind: z.literal("node_removed"),
      target: factTermSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("attr_changed"),
      target: factTermSchema,
      attribute: z.string().min(1),
      expectedValue: factTermSchema.optional()
    })
    .strict(),
  z
    .object({
      kind: z.literal("context_changed"),
      field: z.string().min(1),
      expectedValue: factTermSchema.optional()
    })
    .strict(),
  z
    .object({
      kind: z.literal("data_returned"),
      key: z.string().min(1).optional(),
      valueVar: z.string().min(1).optional()
    })
    .strict()
]);

export type TransitionExpectation = z.infer<typeof transitionExpectationSchema>;

/** Action-effect operator describing preconditions, action invocation, expected state diff, and safety. */
export const transitionRuleSchema = z
  .object({
    kind: z.literal("transition"),
    id: z.string().min(1),
    name: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
    layer: knowledgeLayerSchema,
    evidenceGrade: evidenceGradeSchema,
    provenance: ruleProvenanceSchema,
    when: z.array(conditionClauseSchema),
    do: transitionActionSpecSchema,
    expect: z.array(transitionExpectationSchema),
    safety: actionSafetyLevelSchema,
    enabled: z.boolean().optional()
  })
  .strict();

export type TransitionRule = z.infer<typeof transitionRuleSchema>;
