import { z } from "zod";
import { evidenceGradeSchema, knowledgeLayerSchema } from "../scoring/index.ts";

export const INSPECTOR_NODE_KINDS = [
  "fact",
  "concept",
  "lexicon",
  "fact_rule",
  "transition_rule",
  "method_rule"
] as const;

export const inspectorNodeKindSchema = z.enum(INSPECTOR_NODE_KINDS);

export type InspectorNodeKind = z.infer<typeof inspectorNodeKindSchema>;

export const inspectorDimensionValueSchema = z.union([z.number().finite(), z.string(), z.boolean()]);

export type InspectorDimensionValue = z.infer<typeof inspectorDimensionValueSchema>;

/** Read-only graph node projection of a symbolic knowledge item with multi-dimensional values. */
export const inspectorGraphNodeSchema = z
  .object({
    id: z.string().min(1),
    kind: inspectorNodeKindSchema,
    label: z.string().min(1),
    layer: knowledgeLayerSchema,
    evidenceGrade: evidenceGradeSchema,
    dimensions: z.record(z.string().min(1), inspectorDimensionValueSchema),
    tags: z.array(z.string().min(1)).optional()
  })
  .strict();

export type InspectorGraphNode = z.infer<typeof inspectorGraphNodeSchema>;
