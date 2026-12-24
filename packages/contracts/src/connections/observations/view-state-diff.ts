import { z } from "zod";
import { jsonValueSchema } from "../facts/index.ts";

export const attributeChangeSchema = z
  .object({
    nodeId: z.string().min(1),
    attribute: z.string().min(1),
    previousValue: jsonValueSchema.optional(),
    nextValue: jsonValueSchema.optional()
  })
  .strict();

export type AttributeChange = z.infer<typeof attributeChangeSchema>;

export const contextChangeSchema = z
  .object({
    field: z.string().min(1),
    previousValue: jsonValueSchema.optional(),
    nextValue: jsonValueSchema.optional()
  })
  .strict();

export type ContextChange = z.infer<typeof contextChangeSchema>;

/** Deterministic structural diff between two observed environment views. */
export const viewStateDiffSchema = z
  .object({
    beforeSnapshotId: z.string().min(1).optional(),
    afterSnapshotId: z.string().min(1).optional(),
    nodesAdded: z.array(z.string().min(1)),
    nodesRemoved: z.array(z.string().min(1)),
    attrsChanged: z.array(attributeChangeSchema),
    contextChanged: z.array(contextChangeSchema),
    dataReturned: jsonValueSchema.optional(),
    actionId: z.string().min(1).optional(),
    targetNodeId: z.string().min(1).optional(),
    recordedAtMs: z.number().nonnegative().optional()
  })
  .strict();

export type ViewStateDiff = z.infer<typeof viewStateDiffSchema>;
