import { z } from "zod";
import { knowledgeFactSchema } from "../facts/index.ts";
import { conceptLexiconEntrySchema } from "../lexicon/index.ts";
import { factRuleSchema, methodRuleSchema, transitionRuleSchema } from "../rules/index.ts";
import { ruleProvenanceSchema } from "../scoring/index.ts";
import { inspectorGraphEdgeSchema } from "./edge.ts";
import { inspectorGraphNodeSchema } from "./node.ts";

export const inspectorItemPayloadSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("fact"),
      fact: knowledgeFactSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("concept"),
      concept: z.string().min(1),
      relatedFactIds: z.array(z.string().min(1)),
      lexiconEntryIds: z.array(z.string().min(1)),
      summary: z.string().min(1).optional()
    })
    .strict(),
  z
    .object({
      kind: z.literal("lexicon"),
      entry: conceptLexiconEntrySchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("fact_rule"),
      rule: factRuleSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("transition_rule"),
      rule: transitionRuleSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("method_rule"),
      rule: methodRuleSchema
    })
    .strict()
]);

export type InspectorItemPayload = z.infer<typeof inspectorItemPayloadSchema>;

/** Detailed view of a single symbolic model item with provenance and incident connections. */
export const inspectorItemDetailSchema = z
  .object({
    node: inspectorGraphNodeSchema,
    payload: inspectorItemPayloadSchema,
    provenance: ruleProvenanceSchema.optional(),
    incomingEdges: z.array(inspectorGraphEdgeSchema),
    outgoingEdges: z.array(inspectorGraphEdgeSchema),
    relatedProofTreeIds: z.array(z.string().min(1)).optional()
  })
  .strict();

export type InspectorItemDetail = z.infer<typeof inspectorItemDetailSchema>;
