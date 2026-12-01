import type { ZodTypeAny } from "zod";
import type { JsonObject, JsonValue } from "../../../core.ts";
import { EnvironmentDefinitionError } from "../error/index.ts";
import { isEnvironmentNodeIdSchema } from "../node-id/index.ts";
import type { EnvironmentAction } from "./type.ts";

type Def = {
  typeName?: string;
  description?: string;
  innerType?: ZodTypeAny;
  type?: ZodTypeAny;
  values?: readonly string[];
  value?: unknown;
  checks?: readonly { kind: string; value?: number; inclusive?: boolean }[];
  shape?: () => Record<string, ZodTypeAny>;
};

function unsupported(path: string, what: string): never {
  throw new EnvironmentDefinitionError("environment.unsupported_param", `${path} is ${what}; a model tool takes strings, numbers, booleans, enums, literals, optionals, arrays and objects.`);
}

function convertObject(shape: Record<string, ZodTypeAny>, path: string, top: boolean): JsonObject {
  const properties: JsonObject = {};
  const required: string[] = [];
  for (const [name, schema] of Object.entries(shape)) {
    properties[name] = convert(schema, `${path}.${name}`, top);
    if ((schema._def as Def).typeName !== "ZodOptional") required.push(name);
  }
  return { type: "object", properties, required, additionalProperties: false };
}

function convert(schema: ZodTypeAny, path: string, top: boolean): JsonObject {
  const def = schema._def as Def;
  const out = convertKind(schema, def, path, top);
  if (def.description !== undefined && out.description === undefined) out.description = def.description;
  return out;
}

function convertKind(schema: ZodTypeAny, def: Def, path: string, top: boolean): JsonObject {
  switch (def.typeName) {
    case "ZodString":
      if (isEnvironmentNodeIdSchema(schema) && !top) unsupported(path, "a node id outside a top-level parameter");
      return { type: "string" };
    case "ZodNumber": {
      const out: JsonObject = { type: "number" };
      for (const check of def.checks ?? []) {
        if (check.kind === "int") out.type = "integer";
        else if (check.kind === "min" && check.value !== undefined) out[check.inclusive === false ? "exclusiveMinimum" : "minimum"] = check.value;
        else if (check.kind === "max" && check.value !== undefined) out[check.inclusive === false ? "exclusiveMaximum" : "maximum"] = check.value;
      }
      return out;
    }
    case "ZodBoolean":
      return { type: "boolean" };
    case "ZodEnum":
      return { type: "string", enum: [...(def.values ?? [])] };
    case "ZodLiteral": {
      const value = def.value;
      if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") return unsupported(path, "a literal that is not a string, number or boolean");
      return { type: typeof value, const: value as JsonValue };
    }
    case "ZodOptional":
      return convert(def.innerType as ZodTypeAny, path, top);
    case "ZodArray": {
      const item = def.type as ZodTypeAny;
      if (isEnvironmentNodeIdSchema(item)) unsupported(path, "a list of node ids");
      return { type: "array", items: convert(item, `${path}[]`, false) };
    }
    case "ZodObject":
      return convertObject((def.shape as () => Record<string, ZodTypeAny>)(), path, false);
    default:
      return unsupported(path, `a ${def.typeName ?? "value"} schema`);
  }
}

/** The JSON Schema of an action's parameters, for a model tool. Throws `environment.unsupported_param` for a kind a model tool cannot take. */
export function environmentActionInputSchema(action: EnvironmentAction): JsonObject {
  return convertObject(action.params.shape, "params", true);
}
