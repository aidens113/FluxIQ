import { z } from "zod";
import { jsonPrimitiveSchema } from "./json-value.ts";

export const literalFactTermSchema = z
  .object({
    kind: z.literal("literal"),
    value: jsonPrimitiveSchema
  })
  .strict();

export const nodeIdFactTermSchema = z
  .object({
    kind: z.literal("nodeId"),
    nodeId: z.string().min(1)
  })
  .strict();

export const variableFactTermSchema = z
  .object({
    kind: z.literal("variable"),
    name: z.string().min(1),
    valueType: z.string().min(1).optional()
  })
  .strict();

export const factTermSchema = z.discriminatedUnion("kind", [
  literalFactTermSchema,
  nodeIdFactTermSchema,
  variableFactTermSchema
]);

export type LiteralFactTerm = z.infer<typeof literalFactTermSchema>;
export type NodeIdFactTerm = z.infer<typeof nodeIdFactTermSchema>;
export type VariableFactTerm = z.infer<typeof variableFactTermSchema>;
export type FactTerm = z.infer<typeof factTermSchema>;
