import { z } from "zod";
import { jsonObjectSchema, knowledgeFactSchema } from "../facts/index.ts";
import { conceptLexiconEntrySchema } from "../lexicon/index.ts";
import { connectionRuleSchema } from "../rules/index.ts";
import { knowledgeLayerSchema } from "../scoring/index.ts";

const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;

/** Versioned, portable symbolic knowledge artifact shared across Core and clients. */
export const knowledgePackSchema = z
  .object({
    schemaVersion: z.string().min(1),
    id: z.string().min(1),
    version: z.string().min(1),
    name: z.string().min(1),
    description: z.string().min(1).optional(),
    layer: knowledgeLayerSchema,
    environmentId: z.string().min(1).optional(),
    license: z.string().min(1).optional(),
    createdAtMs: z.number().nonnegative().optional(),
    dependsOn: z.array(z.string().min(1)).optional(),
    facts: z.array(knowledgeFactSchema),
    lexicon: z.array(conceptLexiconEntrySchema),
    rules: z.array(connectionRuleSchema),
    metadata: jsonObjectSchema.optional(),
    digest: z.string().regex(SHA256_HEX_PATTERN).optional()
  })
  .strict();

export type KnowledgePack = z.infer<typeof knowledgePackSchema>;
