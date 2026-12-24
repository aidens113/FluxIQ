import { z } from "zod";
import { knowledgeLayerSchema } from "../scoring/index.ts";

export const INSPECTOR_EDGE_KINDS = [
  "is_a",
  "part_of",
  "contains",
  "indicates",
  "negates",
  "has_property",
  "grounds_concept",
  "depends_on",
  "asserts",
  "decomposes_into",
  "derived_from",
  "refines",
  "conflicts_with",
  "shadows"
] as const;

export const inspectorEdgeKindSchema = z.enum(INSPECTOR_EDGE_KINDS);

export type InspectorEdgeKind = z.infer<typeof inspectorEdgeKindSchema>;

/** Directed relationship between two projected symbolic model nodes. */
export const inspectorGraphEdgeSchema = z
  .object({
    id: z.string().min(1),
    sourceId: z.string().min(1),
    targetId: z.string().min(1),
    kind: inspectorEdgeKindSchema,
    label: z.string().min(1).optional(),
    weight: z.number().finite().optional(),
    confidence: z.number().finite().min(0).max(1).optional(),
    layer: knowledgeLayerSchema.optional()
  })
  .strict();

export type InspectorGraphEdge = z.infer<typeof inspectorGraphEdgeSchema>;
