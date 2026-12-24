import { z } from "zod";
import { factAtomSchema } from "../facts/index.ts";
import { truthValueSchema } from "../truth/index.ts";

export const ACTION_SAFETY_LEVELS = ["read_only", "reversible", "lasting"] as const;

export const actionSafetyLevelSchema = z.enum(ACTION_SAFETY_LEVELS);

export type ActionSafetyLevel = z.infer<typeof actionSafetyLevelSchema>;

export const conditionClauseSchema = z
  .object({
    atom: factAtomSchema,
    expectedTruth: truthValueSchema.optional()
  })
  .strict();

export type ConditionClause = z.infer<typeof conditionClauseSchema>;
