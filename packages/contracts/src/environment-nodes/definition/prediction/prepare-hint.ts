import { z } from "zod";
import { fluxNodeFieldSchemas } from "../../../fluxnode/fields/index.ts";
import { jsonObjectSchema } from "../../../fluxnode/json/index.ts";

/**
 * Advisory, non-blocking hint emitted before post-action state finishes settling so a client
 * can overlap local preparation with step settlement. Never carries secret values.
 */
export const environmentPrepareHintSchema = z
  .object({
    hintId: fluxNodeFieldSchemas.id,
    taskId: z.string().min(1),
    predictedAction: z.string().min(1),
    targetIdentityDigests: z.array(z.string().min(1)).readonly(),
    params: jsonObjectSchema.optional(),
    confidence: z.number().finite().min(0).max(1),
    matchTier: z.enum(["settled", "coarse"]),
    expiresAtMs: fluxNodeFieldSchemas.epochMs
  })
  .strict();

export type EnvironmentPrepareHint = z.infer<typeof environmentPrepareHintSchema>;
