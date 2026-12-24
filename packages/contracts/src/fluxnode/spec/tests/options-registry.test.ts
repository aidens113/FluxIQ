// The options schema is written from the settings registry (settings plan, E1): every option is a
// registered setting carried by `options`, settable at all seven layers, validated by the very
// schema its registry entry declares, and the option names stay the developer's API.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { SETTING_LAYERS, SETTINGS_REGISTRY } from "../../../settings/index.ts";
import { fluxNodeOptionsSchema } from "../index.ts";

describe("fluxNodeOptionsSchema and the settings registry", () => {
  it("holds exactly the registry's `options` keys, each validated by its entry's own schema", () => {
    const byKey = new Map(SETTINGS_REGISTRY.map((definition) => [definition.key, definition]));
    const shape = Object.entries(fluxNodeOptionsSchema.shape).map(([key, schema]) => [key, (schema as z.ZodOptional<z.ZodTypeAny>).unwrap()] as const);
    expect(shape.map(([key]) => key).sort()).toEqual(SETTINGS_REGISTRY.filter((definition) => definition.carrier === "options").map((definition) => definition.key).sort());
    for (const [key, schema] of shape) {
      expect(schema, key).toBe(byKey.get(key)?.schema);
      expect(byKey.get(key)?.layers, key).toEqual(SETTING_LAYERS);
    }
  });

  it("keeps every option a FluxNode had before the registry, by the same name", () => {
    for (const key of ["retries", "judge", "budgetUsd", "model", "mode", "timeoutMs", "humanness", "recordings", "offlineEngine", "prediction"]) {
      expect(Object.keys(fluxNodeOptionsSchema.shape), key).toContain(key);
    }
  });

  it("still refuses an unknown option", () => {
    expect(fluxNodeOptionsSchema.safeParse({ retrys: 4 }).success).toBe(false);
  });

  it("validates reasoner and teacherOnGap options against their declared modes", () => {
    expect(fluxNodeOptionsSchema.safeParse({ reasoner: "llm", teacherOnGap: "auto" }).success).toBe(true);
    expect(fluxNodeOptionsSchema.safeParse({ reasoner: "symbolic", teacherOnGap: "off" }).success).toBe(true);
    expect(fluxNodeOptionsSchema.safeParse({ reasoner: "neural" }).success).toBe(false);
    expect(fluxNodeOptionsSchema.safeParse({ teacherOnGap: "always" }).success).toBe(false);
  });
});
