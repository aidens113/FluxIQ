import { z } from "zod";
import { goalSelectionDirectionSchema } from "./constraint.ts";

export const extractionSortSchema = z
  .object({
    field: z.string().min(1),
    direction: goalSelectionDirectionSchema,
    applyInEnvironment: z.boolean().optional()
  })
  .strict();

export type ExtractionSort = z.infer<typeof extractionSortSchema>;

export const extractionPolicySchema = z
  .object({
    batchLimit: z.number().int().positive().optional(),
    rowLimit: z.number().int().positive().optional(),
    dedupeBy: z.union([z.literal("all"), z.array(z.string().min(1)).min(1)]).optional(),
    preserveOrder: z.boolean().optional(),
    optionalFields: z.array(z.string().min(1)).optional(),
    minFieldCoverage: z.number().min(0).max(1).optional(),
    sourceHint: z.string().min(1).optional(),
    sort: extractionSortSchema.optional()
  })
  .strict();

export type ExtractionPolicy = z.infer<typeof extractionPolicySchema>;
