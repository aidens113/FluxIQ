import { z } from "zod";

/** Dimension-agnostic axis-aligned spatial extent scoped to an explicit reference frame and unit. */
export const spatialExtentSchema = z
  .object({
    kind: z.literal("spatial_extent"),
    min: z.array(z.number().finite()).min(1),
    max: z.array(z.number().finite()).min(1),
    unit: z.string().min(1),
    frameId: z.string().min(1)
  })
  .strict()
  .refine((extent) => extent.min.length === extent.max.length, {
    message: "spatial_extent min and max component arrays must have equal length."
  })
  .refine(
    (extent) => extent.min.every((value, index) => value <= (extent.max[index] ?? Number.NEGATIVE_INFINITY)),
    {
      message: "spatial_extent min components must be less than or equal to max components."
    }
  );

export type SpatialExtent = z.infer<typeof spatialExtentSchema>;
