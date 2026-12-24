import { z } from "zod";

export const ruleProvenanceSchema = z
  .object({
    supportCount: z.number().int().nonnegative(),
    distinctContextCount: z.number().int().nonnegative(),
    logicalCounterexampleCount: z.number().int().nonnegative(),
    environmentFaultCount: z.number().int().nonnegative(),
    specificity: z.number().nonnegative(),
    recencyMs: z.number().nonnegative(),
    linguisticMatchStrength: z.number().min(0).max(1),
    supportIds: z.array(z.string().min(1)),
    logicalCounterexampleIds: z.array(z.string().min(1)),
    source: z.string().min(1).optional(),
    updatedAtMs: z.number().nonnegative().optional()
  })
  .strict();

export type RuleProvenance = z.infer<typeof ruleProvenanceSchema>;
