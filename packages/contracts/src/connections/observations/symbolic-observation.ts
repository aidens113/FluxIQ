import { z } from "zod";
import { factTermSchema } from "../facts/index.ts";
import { evidenceGradeSchema } from "../scoring/index.ts";
import { truthValueSchema } from "../truth/index.ts";

/** Transient per-run observation grounded from an environment view or action outcome. */
export const symbolicObservationSchema = z
  .object({
    id: z.string().min(1),
    predicate: z.string().min(1),
    args: z.array(factTermSchema).min(1),
    truth: truthValueSchema,
    stepIndex: z.number().int().nonnegative(),
    observedAtMs: z.number().nonnegative(),
    nodeId: z.string().min(1).optional(),
    evidenceGrade: evidenceGradeSchema,
    matchStrength: z.number().min(0).max(1).optional(),
    source: z.string().min(1).optional()
  })
  .strict();

export type SymbolicObservation = z.infer<typeof symbolicObservationSchema>;
