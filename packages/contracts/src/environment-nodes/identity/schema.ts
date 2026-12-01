import { z } from "zod";
import type { EnvironmentNodeIdentity } from "./type.ts";

const unit = z.number().min(0).max(1);

// The cast bridges optional keys (see the node schema).
export const environmentNodeIdentitySchema = z.object({
  idFrom: z.array(z.string()).readonly(),
  sameNodeAt: unit.optional(),
  ambiguousWithin: unit.optional()
}) as unknown as z.ZodType<EnvironmentNodeIdentity, z.ZodTypeDef, unknown>;
