import type { SchemaNode } from "./schema-node.ts";

/** The schema of what is at `path` inside a value of `node`; `undefined` where that depends on the value (a union's member). */
export function schemaAt(node: SchemaNode, path: readonly (string | number)[]): SchemaNode | undefined {
  let here: SchemaNode | undefined = node;
  for (const name of path) {
    const definition: SchemaNode["_def"] = here._def;
    if (definition.typeName === "ZodArray") here = definition.type;
    else if (definition.typeName === "ZodRecord") here = definition.valueType;
    else if (definition.typeName === "ZodObject") here = definition.shape?.()[name];
    else return undefined;
    if (here === undefined) return undefined;
  }
  return here;
}
