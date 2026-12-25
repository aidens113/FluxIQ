import { z } from "zod";

export const REFERENCE_FRAME_KINDS = [
  "observer_relative",
  "world_stationary",
  "attached_to_node",
  "independently_moving"
] as const;

/** Classifies how a spatial coordinate frame moves relative to the observer and environment. */
export const referenceFrameKindSchema = z.enum(REFERENCE_FRAME_KINDS);

export type ReferenceFrameKind = z.infer<typeof referenceFrameKindSchema>;

/** Named spatial reference frame anchored to the observer, world, or an environment node. */
export const referenceFrameSchema = z
  .object({
    frameId: z.string().min(1),
    kind: referenceFrameKindSchema,
    anchorNodeId: z.string().min(1).optional()
  })
  .strict();

export type ReferenceFrame = z.infer<typeof referenceFrameSchema>;
