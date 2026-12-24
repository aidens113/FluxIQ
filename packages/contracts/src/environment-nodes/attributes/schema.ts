import { z } from "zod";
import { ENVIRONMENT_NODE_COMPARES } from "../compare.ts";
import { isEnvironmentNodeReference } from "./is-node-reference.ts";
import { ENVIRONMENT_NODE_MODEL_FORMATS } from "./model-format.ts";
import type { EnvironmentNodeAttributes } from "./type.ts";

// The cast bridges optional keys (see the node schema).
export const environmentNodeAttributesSchema = z.record(
  z.object({
    weight: z.number().finite().nonnegative().optional(),
    compare: z.enum(ENVIRONMENT_NODE_COMPARES).optional(),
    separators: z.string().optional(),
    showToModel: z.boolean().optional(),
    exposeToReasoner: z.boolean().optional(),
    modelFormat: z.enum(ENVIRONMENT_NODE_MODEL_FORMATS).optional(),
    state: z.union([z.literal(true), z.literal("chosen")]).optional()
  }).refine((declaration) => declaration.state === undefined || (declaration.weight ?? 0) === 0, { message: "A state carries no weight." }).refine((declaration) => !(isEnvironmentNodeReference(declaration) && (declaration.weight ?? 0) > 0), { message: "A reference to another node carries no weight." })
) as unknown as z.ZodType<EnvironmentNodeAttributes, z.ZodTypeDef, unknown>;
