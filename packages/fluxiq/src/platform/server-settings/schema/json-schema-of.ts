import { numberBounds } from "./number-bounds.ts";
import type { SchemaNode } from "./schema-node.ts";

/** A JSON Schema (2020-12), as data. */
export type JsonSchema = Record<string, unknown>;

/** The JSON Schema of one of the registry's schemas. A kind no setting uses yet throws, so a new one is added here, never dropped. */
export function jsonSchemaOf(node: SchemaNode): JsonSchema {
  const definition = node._def;
  switch (definition.typeName) {
    case "ZodNumber": {
      const { whole, min, max } = numberBounds(node);
      return { type: whole ? "integer" : "number", ...(min === undefined ? {} : { minimum: min }), ...(max === undefined ? {} : { maximum: max }) };
    }
    case "ZodBoolean": return { type: "boolean" };
    case "ZodString": {
      const bound = (kind: string): number | undefined => definition.checks?.find((check) => check.kind === kind)?.value;
      const pattern = definition.checks?.find(({ regex }) => regex !== undefined)?.regex?.source;
      const min = bound("min");
      const max = bound("max");
      return { type: "string", ...(min === undefined ? {} : { minLength: min }), ...(max === undefined ? {} : { maxLength: max }), ...(pattern === undefined ? {} : { pattern }) };
    }
    case "ZodEnum": return { enum: [...(definition.values ?? [])] };
    case "ZodLiteral": return { const: definition.value };
    case "ZodArray": return {
      type: "array",
      ...(definition.minLength ? { minItems: definition.minLength.value } : {}),
      ...(definition.maxLength ? { maxItems: definition.maxLength.value } : {}),
      items: jsonSchemaOf(definition.type as SchemaNode)
    };
    case "ZodRecord": return { type: "object", additionalProperties: jsonSchemaOf(definition.valueType as SchemaNode) };
    case "ZodObject": {
      const shape = definition.shape?.() ?? {};
      return { type: "object", additionalProperties: false, required: Object.keys(shape), properties: Object.fromEntries(Object.entries(shape).map(([name, field]) => [name, jsonSchemaOf(field)])) };
    }
    case "ZodDiscriminatedUnion": return { oneOf: (definition.options ?? []).map(jsonSchemaOf) };
    default: throw new Error(`The settings file's schema has no words for a ${definition.typeName}; add it to jsonSchemaOf.`);
  }
}
