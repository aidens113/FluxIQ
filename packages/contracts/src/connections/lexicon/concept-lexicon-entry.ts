import { z } from "zod";
import { evidenceGradeSchema, knowledgeLayerSchema } from "../scoring/index.ts";
import { polaritySchema } from "./polarity.ts";

export const LEXICON_PARTS_OF_SPEECH = [
  "verb",
  "noun",
  "adjective",
  "adverb",
  "phrase",
  "symbol"
] as const;

export const lexiconPartOfSpeechSchema = z.enum(LEXICON_PARTS_OF_SPEECH);

export type LexiconPartOfSpeech = z.infer<typeof lexiconPartOfSpeechSchema>;

export const conceptLexiconEntrySchema = z
  .object({
    id: z.string().min(1),
    concept: z.string().min(1),
    surfaceForms: z.array(z.string().min(1)).min(1),
    polarity: polaritySchema,
    partOfSpeech: lexiconPartOfSpeechSchema.optional(),
    layer: knowledgeLayerSchema,
    evidenceGrade: evidenceGradeSchema,
    matchWeight: z.number().min(0).max(1).optional(),
    negatesConcepts: z.array(z.string().min(1)).optional(),
    synonyms: z.array(z.string().min(1)).optional(),
    source: z.string().min(1).optional(),
    license: z.string().min(1).optional()
  })
  .strict();

export type ConceptLexiconEntry = z.infer<typeof conceptLexiconEntrySchema>;
