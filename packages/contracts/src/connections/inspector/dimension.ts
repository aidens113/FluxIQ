import { z } from "zod";

export const INSPECTOR_DIMENSION_TYPES = [
  "categorical",
  "numeric",
  "boolean",
  "timestamp_ms"
] as const;

export const inspectorDimensionTypeSchema = z.enum(INSPECTOR_DIMENSION_TYPES);

export type InspectorDimensionType = z.infer<typeof inspectorDimensionTypeSchema>;

/** Metadata describing one sliceable, sortable, or visualizable model dimension. */
export const inspectorDimensionDescriptorSchema = z
  .object({
    key: z.string().min(1),
    label: z.string().min(1),
    description: z.string().min(1).optional(),
    valueType: inspectorDimensionTypeSchema,
    categories: z.array(z.string().min(1)).optional(),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    unit: z.string().min(1).optional(),
    filterable: z.boolean().optional(),
    sortable: z.boolean().optional()
  })
  .strict();

export type InspectorDimensionDescriptor = z.infer<typeof inspectorDimensionDescriptorSchema>;
