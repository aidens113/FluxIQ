import { z } from "zod";
import { factTermSchema, type FactTerm } from "../facts/index.ts";
import {
  goalConstraintOperatorSchema,
  goalFilterValueKindSchema,
  type GoalConstraintOperator,
  type GoalFilterValueKind
} from "./constraint.ts";

export type GoalFilterPredicate = {
  kind: "predicate";
  field: string;
  operator: GoalConstraintOperator;
  value: FactTerm;
  targetFields?: string[] | undefined;
  unit?: string | undefined;
  valueKind?: GoalFilterValueKind | undefined;
};

export type GoalFilterExpr =
  | { kind: "and"; exprs: GoalFilterExpr[] }
  | { kind: "or"; exprs: GoalFilterExpr[] }
  | { kind: "not"; expr: GoalFilterExpr }
  | GoalFilterPredicate;

export const goalFilterPredicateSchema = z
  .object({
    kind: z.literal("predicate"),
    field: z.string().min(1),
    operator: goalConstraintOperatorSchema,
    value: factTermSchema,
    targetFields: z.array(z.string().min(1)).min(1).optional(),
    unit: z.string().min(1).optional(),
    valueKind: goalFilterValueKindSchema.optional()
  })
  .strict();

export const goalFilterExprSchema: z.ZodType<GoalFilterExpr> = z.lazy(() =>
  z.discriminatedUnion("kind", [
    z
      .object({
        kind: z.literal("and"),
        exprs: z.array(goalFilterExprSchema).min(1)
      })
      .strict(),
    z
      .object({
        kind: z.literal("or"),
        exprs: z.array(goalFilterExprSchema).min(1)
      })
      .strict(),
    z
      .object({
        kind: z.literal("not"),
        expr: goalFilterExprSchema
      })
      .strict(),
    goalFilterPredicateSchema
  ])
);
