import { z } from "zod";
import { retrySafetySchema } from "../recovery/index.ts";
import { lifecycleStateSchema } from "./state.ts";

/** Declarative edge in a domain-neutral entity lifecycle state machine. */
export const lifecycleTransitionSchema = z
  .object({
    machineId: z.string().min(1),
    fromState: lifecycleStateSchema,
    toState: lifecycleStateSchema,
    actionClass: z.string().min(1),
    prerequisites: z.array(z.string().min(1)).optional(),
    compensatingActionClass: z.string().min(1).optional(),
    retrySafety: retrySafetySchema.optional(),
    idempotent: z.boolean().optional(),
    terminalTarget: z.boolean().optional()
  })
  .strict();

export type LifecycleTransition = z.infer<typeof lifecycleTransitionSchema>;
