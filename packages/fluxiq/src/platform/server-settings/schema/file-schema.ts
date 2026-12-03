import { SERVER_FILE_SETTINGS } from "../registry/index.ts";
import { jsonSchemaOf, type JsonSchema } from "./json-schema-of.ts";
import type { SchemaNode } from "./schema-node.ts";

/**
 * The JSON Schema of `fluxiq.settings.json`, made from the registry. The package ships it as
 * `schemas/fluxiq.settings.schema.json` for editors, and a test keeps the two equal
 * (`FLUXIQ_REGENERATE_SETTINGS_SCHEMA=1` writes it).
 */
export function serverSettingsFileSchema(): JsonSchema {
  const settings = group("Global values for this server, by setting name. Anything left out keeps Core's default.");
  for (const definition of SERVER_FILE_SETTINGS) {
    const parts = definition.key.split(".");
    let node = settings;
    for (const part of parts.slice(0, -1)) {
      const properties = node["properties"] as Record<string, JsonSchema>;
      node = properties[part] ??= group();
    }
    (node["properties"] as Record<string, JsonSchema>)[parts.at(-1) as string] = {
      description: definition.derivedDefault === undefined ? definition.description : `${definition.description} Default: ${definition.derivedDefault}`,
      ...(definition.default === undefined ? {} : { default: definition.default }),
      ...jsonSchemaOf(definition.schema as unknown as SchemaNode)
    };
  }
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "https://getfluxiq.com/schemas/fluxiq.settings.json",
    title: "fluxiq.settings.json",
    description: "The global settings of one FluxIQ server, given with `fluxiq dev --settings <file>` or FLUXIQ_SETTINGS_FILE and read once when it starts. Never holds a secret.",
    type: "object",
    additionalProperties: false,
    required: ["version", "settings"],
    properties: {
      $schema: { type: "string", description: "The schema this file follows (for editors)." },
      version: { const: 1, description: "The file's format." },
      settings
    }
  };
}

function group(description?: string): JsonSchema {
  return { ...(description === undefined ? {} : { description }), type: "object", additionalProperties: false, properties: {} };
}
