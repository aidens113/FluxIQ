import { z } from "zod";
import { factTermSchema } from "../facts/index.ts";

export const GOAL_CONSTRAINT_OPERATORS = [
  "eq",
  "neq",
  "lt",
  "lte",
  "gt",
  "gte",
  "contains",
  "in",
  "matches_concept"
] as const;

export const goalConstraintOperatorSchema = z.enum(GOAL_CONSTRAINT_OPERATORS);

export type GoalConstraintOperator = z.infer<typeof goalConstraintOperatorSchema>;

export const GOAL_FILTER_VALUE_KINDS = ["number", "date", "duration", "text"] as const;

export const goalFilterValueKindSchema = z.enum(GOAL_FILTER_VALUE_KINDS);

export type GoalFilterValueKind = z.infer<typeof goalFilterValueKindSchema>;

export const goalConstraintSchema = z
  .object({
    field: z.string().min(1),
    operator: goalConstraintOperatorSchema,
    value: factTermSchema,
    targetFields: z.array(z.string().min(1)).min(1).optional(),
    unit: z.string().min(1).optional(),
    valueKind: goalFilterValueKindSchema.optional()
  })
  .strict();

export type GoalConstraint = z.infer<typeof goalConstraintSchema>;

export const GOAL_SELECTION_DIRECTIONS = ["asc", "desc"] as const;

export const goalSelectionDirectionSchema = z.enum(GOAL_SELECTION_DIRECTIONS);

export type GoalSelectionDirection = z.infer<typeof goalSelectionDirectionSchema>;

export const goalSelectionSchema = z
  .object({
    targetVar: z.string().min(1),
    orderBy: z.string().min(1).optional(),
    direction: goalSelectionDirectionSchema.optional(),
    limit: z.number().int().positive().optional()
  })
  .strict();

export type GoalSelection = z.infer<typeof goalSelectionSchema>;
