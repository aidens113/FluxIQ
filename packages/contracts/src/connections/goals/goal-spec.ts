import { z } from "zod";
import type { JsonValue } from "../../core.ts";
import { factAtomSchema, jsonValueSchema, type FactAtom } from "../facts/index.ts";
import { conditionClauseSchema, type ConditionClause } from "../rules/index.ts";
import {
  goalConstraintSchema,
  goalSelectionSchema,
  type GoalConstraint,
  type GoalSelection
} from "./constraint.ts";
import { extractionPolicySchema, type ExtractionPolicy } from "./extraction-policy.ts";
import { goalFilterExprSchema, type GoalFilterExpr } from "./filter.ts";

type GoalSpecCommon = {
  id?: string | undefined;
  constraints?: GoalConstraint[] | undefined;
  select?: GoalSelection | undefined;
  verify?: ConditionClause[] | undefined;
  inputBindings?: Record<string, JsonValue> | undefined;
  sourceTextHash?: string | undefined;
};

export type AchieveFactsGoalSpec = GoalSpecCommon & {
  kind: "achieve_facts";
  facts: ConditionClause[];
};

export type ExtractDataGoalSpec = GoalSpecCommon & {
  kind: "extract_data";
  fields: string[];
  fromPattern?: FactAtom | undefined;
  filter?: GoalFilterExpr | undefined;
  extraction?: ExtractionPolicy | undefined;
};

export type SequenceGoalSpec = GoalSpecCommon & {
  kind: "sequence";
  steps: GoalSpec[];
  latchCompleted?: boolean | undefined;
};

export type AnyOfGoalSpec = GoalSpecCommon & {
  kind: "any_of";
  alternatives: GoalSpec[];
};

export type ForEachGoalSpec = GoalSpecCommon & {
  kind: "for_each";
  source: ExtractDataGoalSpec;
  limit?: number | undefined;
  itemGoal: GoalSpec;
  returnToSource?: boolean | undefined;
};

export type GoalSpec =
  | AchieveFactsGoalSpec
  | ExtractDataGoalSpec
  | SequenceGoalSpec
  | AnyOfGoalSpec
  | ForEachGoalSpec;

const goalSpecCommonShape = {
  id: z.string().min(1).optional(),
  constraints: z.array(goalConstraintSchema).optional(),
  select: goalSelectionSchema.optional(),
  verify: z.array(conditionClauseSchema).optional(),
  inputBindings: z.record(z.string().min(1), jsonValueSchema).optional(),
  sourceTextHash: z.string().min(1).optional()
};

const extractDataGoalSpecSchema = z
  .object({
    kind: z.literal("extract_data"),
    fields: z.array(z.string().min(1)).min(1),
    fromPattern: factAtomSchema.optional(),
    filter: goalFilterExprSchema.optional(),
    extraction: extractionPolicySchema.optional(),
    ...goalSpecCommonShape
  })
  .strict();

export const goalSpecSchema: z.ZodType<GoalSpec> = z.lazy(() =>
  z.discriminatedUnion("kind", [
    z
      .object({
        kind: z.literal("achieve_facts"),
        facts: z.array(conditionClauseSchema).min(1),
        ...goalSpecCommonShape
      })
      .strict(),
    extractDataGoalSpecSchema,
    z
      .object({
        kind: z.literal("sequence"),
        steps: z.array(goalSpecSchema).min(1),
        latchCompleted: z.boolean().optional(),
        ...goalSpecCommonShape
      })
      .strict(),
    z
      .object({
        kind: z.literal("any_of"),
        alternatives: z.array(goalSpecSchema).min(1),
        ...goalSpecCommonShape
      })
      .strict(),
    z
      .object({
        kind: z.literal("for_each"),
        source: extractDataGoalSpecSchema,
        limit: z.number().int().positive().optional(),
        itemGoal: goalSpecSchema,
        returnToSource: z.boolean().optional(),
        ...goalSpecCommonShape
      })
      .strict()
  ])
);
