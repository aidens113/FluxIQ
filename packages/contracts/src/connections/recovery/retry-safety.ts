import { z } from "zod";

export const RETRY_SAFETY_LEVELS = ["safe", "reconcile_first", "never"] as const;

/** Declares whether repeating an action after failure is safe, requires state reconciliation first, or is forbidden. */
export const retrySafetySchema = z.enum(RETRY_SAFETY_LEVELS);

export type RetrySafety = z.infer<typeof retrySafetySchema>;
