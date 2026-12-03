// Barrel for the settings file's JSON Schema, and for reading the registry's schemas as data: what
// a value must be, for the schema an editor uses and for the words of a refusal.
export { serverSettingsFileSchema } from "./file-schema.ts";
export { jsonSchemaOf } from "./json-schema-of.ts";
export type { JsonSchema } from "./json-schema-of.ts";
export { numberBounds } from "./number-bounds.ts";
export { schemaAt } from "./schema-at.ts";
export type { SchemaNode } from "./schema-node.ts";
