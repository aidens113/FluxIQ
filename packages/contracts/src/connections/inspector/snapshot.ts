import { z } from "zod";
import { inspectorDimensionDescriptorSchema } from "./dimension.ts";
import { inspectorGraphEdgeSchema } from "./edge.ts";
import { inspectorGraphNodeSchema } from "./node.ts";

/** Full read-only projection of a loaded symbolic knowledge model for interactive inspection. */
export const inspectorGraphSnapshotSchema = z
  .object({
    modelDigest: z.string().min(1),
    generatedAtMs: z.number().nonnegative(),
    packIds: z.array(z.string().min(1)),
    dimensions: z.array(inspectorDimensionDescriptorSchema),
    nodes: z.array(inspectorGraphNodeSchema),
    edges: z.array(inspectorGraphEdgeSchema),
    countsByKind: z.record(z.string().min(1), z.number().int().nonnegative()).optional(),
    countsByLayer: z.record(z.string().min(1), z.number().int().nonnegative()).optional()
  })
  .strict();

export type InspectorGraphSnapshot = z.infer<typeof inspectorGraphSnapshotSchema>;
