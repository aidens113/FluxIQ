import { z } from "zod";
import { factTermSchema } from "../facts/index.ts";
import { conditionClauseSchema } from "../rules/index.ts";

export const instantExecutionModeSchema = z
  .object({
    kind: z.literal("instant")
  })
  .strict();

export const holdMsExecutionModeSchema = z
  .object({
    kind: z.literal("hold_ms"),
    durationMs: z.number().finite().positive()
  })
  .strict();

export const untilConditionExecutionModeSchema = z
  .object({
    kind: z.literal("until_condition"),
    stopWhen: z.array(conditionClauseSchema).min(1),
    maxDurationMs: z.number().finite().positive(),
    feedbackMetric: z.string().min(1).optional()
  })
  .strict();

export const stepTowardExecutionModeSchema = z
  .object({
    kind: z.literal("step_toward"),
    target: factTermSchema,
    metric: z.string().min(1),
    goalValue: factTermSchema,
    tolerance: z.number().finite().nonnegative(),
    maxDurationMs: z.number().finite().positive()
  })
  .strict();

/**
 * Domain-neutral supervisory execution hooks for discrete or client-managed continuous actions.
 * High-frequency servoing stays inside client adapters; Core issues discrete supervisory directives.
 */
export const actionExecutionModeSchema = z.discriminatedUnion("kind", [
  instantExecutionModeSchema,
  holdMsExecutionModeSchema,
  untilConditionExecutionModeSchema,
  stepTowardExecutionModeSchema
]);

export type InstantExecutionMode = z.infer<typeof instantExecutionModeSchema>;
export type HoldMsExecutionMode = z.infer<typeof holdMsExecutionModeSchema>;
export type UntilConditionExecutionMode = z.infer<typeof untilConditionExecutionModeSchema>;
export type StepTowardExecutionMode = z.infer<typeof stepTowardExecutionModeSchema>;
export type ActionExecutionMode = z.infer<typeof actionExecutionModeSchema>;
