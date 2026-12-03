import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SERVER_FILE_SETTINGS } from "../../registry/index.ts";
import { serverSettingsFileSchema, type JsonSchema } from "../index.ts";

const SHIPPED = new URL("../../../../../schemas/fluxiq.settings.schema.json", import.meta.url);

/** The dotted keys a schema's settings reach. */
function keysOf(node: JsonSchema, prefix = ""): string[] {
  const properties = node["properties"] as Record<string, JsonSchema> | undefined;
  return Object.entries(properties ?? {}).flatMap(([name, child]) => ("properties" in child && child["description"] === undefined ? keysOf(child, `${prefix}${name}.`) : [`${prefix}${name}`]));
}

describe("the settings file's JSON Schema", () => {
  it("is exactly the schema the package ships (FLUXIQ_REGENERATE_SETTINGS_SCHEMA=1 writes it)", () => {
    const schema = `${JSON.stringify(serverSettingsFileSchema(), null, 2)}\n`;
    if (process.env["FLUXIQ_REGENERATE_SETTINGS_SCHEMA"] === "1") {
      mkdirSync(new URL("./", SHIPPED), { recursive: true });
      writeFileSync(SHIPPED, schema);
    }
    expect(readFileSync(SHIPPED, "utf8").replaceAll("\r\n", "\n")).toBe(schema);
  });

  it("holds every setting a file may hold and no other, each described, with Core's default when it has one", () => {
    const settings = (serverSettingsFileSchema()["properties"] as Record<string, JsonSchema>)["settings"]!;
    expect(keysOf(settings).sort()).toEqual(SERVER_FILE_SETTINGS.map(({ key }) => key).sort());
    for (const definition of SERVER_FILE_SETTINGS) {
      const node = definition.key.split(".").reduce<JsonSchema>((at, name) => (at["properties"] as Record<string, JsonSchema>)[name]!, settings);
      expect(String(node["description"])).toContain(definition.description);
      expect(node["default"]).toEqual(definition.default);
    }
  });

  it("carries each setting's own bounds", () => {
    const settings = (serverSettingsFileSchema()["properties"] as Record<string, JsonSchema>)["settings"]!["properties"] as Record<string, JsonSchema>;
    expect(settings["retries"]).toMatchObject({ type: "integer", minimum: 3, maximum: 100, default: 3 });
    expect(settings["judge"]).toMatchObject({ enum: ["auto", "always", "off"] });
    expect((settings["deadlines"]!["properties"] as Record<string, JsonSchema>)["llmCallMs"]).toMatchObject({ type: "integer", minimum: 1000, maximum: 45_000 });
    expect(settings["judgeCriteria"]).toMatchObject({ type: "array", maxItems: 20, items: { type: "string" } });
    expect(settings["model"]).toMatchObject({ type: "string" });
    expect(settings["model"]).toHaveProperty("pattern");
  });
});
