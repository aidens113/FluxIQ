import { z } from "zod";

/** Dimension-agnostic spatial vector scoped to an explicit reference frame and unit. */
export const spatialVectorSchema = z
  .object({
    kind: z.literal("spatial_vector"),
    components: z.array(z.number().finite()).min(1),
    unit: z.string().min(1),
    frameId: z.string().min(1)
  })
  .strict();

export type SpatialVector = z.infer<typeof spatialVectorSchema>;
