import type { ZodTypeAny } from "zod";
import { ENVIRONMENT_NODE_ID_MARK } from "./mark.ts";

type Wrapped = { typeName?: string; innerType?: ZodTypeAny; schema?: ZodTypeAny; type?: ZodTypeAny };

/** True when a schema is `environmentNodeId()`, however it is wrapped in optional, nullable, default, readonly, catch, effects or brand. */
export function isEnvironmentNodeIdSchema(schema: ZodTypeAny): boolean {
  const def = schema._def as Wrapped & Record<symbol, unknown>;
  if (def[ENVIRONMENT_NODE_ID_MARK] === true) return true;
  switch (def.typeName) {
    case "ZodOptional":
    case "ZodNullable":
    case "ZodDefault":
    case "ZodReadonly":
    case "ZodCatch":
      return def.innerType !== undefined && isEnvironmentNodeIdSchema(def.innerType);
    case "ZodEffects":
      return def.schema !== undefined && isEnvironmentNodeIdSchema(def.schema);
    case "ZodBranded":
      return def.type !== undefined && isEnvironmentNodeIdSchema(def.type);
    default:
      return false;
  }
}
