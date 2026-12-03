import type { ZodTypeAny } from "zod";
import { isEnvironmentNodeIdSchema } from "./is-environment-node-id-schema.ts";

/** Where a schema takes node ids: here, in each item of a list, or under some of an object's keys. `declared` is every key the object has, with a node id beneath it or not. */
export type EnvironmentNodeIdTree =
  | { kind: "id" }
  | { kind: "list"; item: EnvironmentNodeIdTree }
  | { kind: "object"; declared: readonly string[]; keys: readonly (readonly [string, EnvironmentNodeIdTree])[] };

type Def = { typeName?: string; innerType?: ZodTypeAny; schema?: ZodTypeAny; type?: ZodTypeAny; shape?: () => Record<string, ZodTypeAny> };

/** Where a schema takes node ids, however it is wrapped, or undefined when it takes none. */
export function environmentNodeIdTree(schema: ZodTypeAny): EnvironmentNodeIdTree | undefined {
  if (isEnvironmentNodeIdSchema(schema)) return { kind: "id" };
  const def = schema._def as Def;
  switch (def.typeName) {
    case "ZodOptional":
    case "ZodNullable":
    case "ZodDefault":
    case "ZodReadonly":
    case "ZodCatch":
      return def.innerType && environmentNodeIdTree(def.innerType);
    case "ZodEffects":
      return def.schema && environmentNodeIdTree(def.schema);
    case "ZodBranded":
      return def.type && environmentNodeIdTree(def.type);
    case "ZodArray": {
      const item = def.type && environmentNodeIdTree(def.type);
      return item && { kind: "list", item };
    }
    case "ZodObject": {
      const shape = def.shape?.() ?? {};
      const keys = Object.entries(shape).flatMap(([name, inner]) => {
        const tree = environmentNodeIdTree(inner);
        return tree === undefined ? [] : [[name, tree] as const];
      });
      return keys.length === 0 ? undefined : { kind: "object", declared: Object.keys(shape), keys };
    }
    default:
      return undefined;
  }
}
