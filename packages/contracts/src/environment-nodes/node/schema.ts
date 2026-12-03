import { z } from "zod";
import type { EnvironmentNode } from "./type.ts";

const bounds = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).strict();
const attributeValue = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()).readonly(),
  z.record(z.string()).readonly(),
  bounds
]);

// The cast bridges optional keys: the strict optional-property setting reads zod's `T | undefined` as different from `T?`.
export const environmentNodeSchema = z.lazy((): z.ZodType<EnvironmentNode, z.ZodTypeDef, unknown> =>
  z.object({
    ref: z.string(),
    attributes: z.record(attributeValue),
    secret: z.array(z.string()).readonly().optional(),
    actions: z.array(z.string()).readonly().optional(),
    hidden: z.literal(true).optional(),
    children: z.array(environmentNodeSchema).optional()
  }) as unknown as z.ZodType<EnvironmentNode, z.ZodTypeDef, unknown>
);
