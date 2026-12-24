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
};

export type SequenceGoalSpec = GoalSpecCommon & {
  kind: "sequence";
  steps: GoalSpec[];
};

export type AnyOfGoalSpec = GoalSpecCommon & {
  kind: "any_of";
  alternatives: GoalSpec[];
};

export type GoalSpec =
  | AchieveFactsGoalSpec
  | ExtractDataGoalSpec
  | SequenceGoalSpec
  | AnyOfGoalSpec;

const goalSpecCommonShape = {
  id: z.string().min(1).optional(),
  constraints: z.array(goalConstraintSchema).optional(),
  select: goalSelectionSchema.optional(),
  verify: z.array(conditionClauseSchema).optional(),
  inputBindings: z.record(z.string().min(1), jsonValueSchema).optional(),
  sourceTextHash: z.string().min(1).optional()
};

export const goalSpecSchema: z.ZodType<GoalSpec> = z.lazy(() =>
  z.discriminatedUnion("kind", [
    z
      .object({
        kind: z.literal("achieve_facts"),
        facts: z.array(conditionClauseSchema).min(1),
        ...goalSpecCommonShape
      })
      .strict(),
    z
      .object({
        kind: z.literal("extract_data"),
        fields: z.array(z.string().min(1)).min(1),
        fromPattern: factAtomSchema.optional(),
        ...goalSpecCommonShape
      })
      .strict(),
    z
      .object({
        kind: z.literal("sequence"),
        steps: z.array(goalSpecSchema).min(1),
        ...goalSpecCommonShape
      })
      .strict(),
    z
      .object({
        kind: z.literal("any_of"),
        alternatives: z.array(goalSpecSchema).min(1),
        ...goalSpecCommonShape
      })
      .strict()
  ])
);
