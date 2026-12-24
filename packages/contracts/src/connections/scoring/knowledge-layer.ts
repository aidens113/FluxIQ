import { z } from "zod";

export const KNOWLEDGE_LAYERS = [
  "l1_global",
  "l2_environment",
  "l2_5_workspace",
  "l3_task"
] as const;

export const knowledgeLayerSchema = z.enum(KNOWLEDGE_LAYERS);

export type KnowledgeLayer = z.infer<typeof knowledgeLayerSchema>;
