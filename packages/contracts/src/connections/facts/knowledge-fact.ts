import { z } from "zod";
import { evidenceGradeSchema, knowledgeLayerSchema } from "../scoring/index.ts";
import { truthValueSchema } from "../truth/index.ts";
import { factTermSchema } from "./fact-term.ts";
import { jsonObjectSchema } from "./json-value.ts";

/** Timeless factual or taxonomic statement stored in a read-only shared index. */
export const knowledgeFactSchema = z
  .object({
    id: z.string().min(1),
    predicate: z.string().min(1),
    args: z.array(factTermSchema).min(1),
    truth: truthValueSchema.optional(),
    layer: knowledgeLayerSchema,
    evidenceGrade: evidenceGradeSchema,
    source: z.string().min(1).optional(),
    license: z.string().min(1).optional(),
    metadata: jsonObjectSchema.optional()
  })
  .strict();

export type KnowledgeFact = z.infer<typeof knowledgeFactSchema>;
