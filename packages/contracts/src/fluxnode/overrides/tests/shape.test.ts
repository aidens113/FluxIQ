// The overrides shape is written from the settings registry (settings plan, E1): its leaves are
// exactly the registry's `overrides` keys, each validated by its entry's own schema, with the
// group names and nesting the developer writes unchanged.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { SETTING_LAYERS, SETTINGS_REGISTRY } from "../../../settings/index.ts";
import { fluxNodeOverridesShape } from "../shape.ts";

const byKey = new Map(SETTINGS_REGISTRY.map((definition) => [definition.key, definition]));

/** Every leaf by dotted path, unwrapping `.partial()`'s optionals; a registered key is a leaf whatever its shape (`prompts` is a map). */
function leaves(schema: z.ZodTypeAny, prefix: string[] = []): Map<string, z.ZodTypeAny> {
  const out = new Map<string, z.ZodTypeAny>();
  const inner = schema instanceof z.ZodOptional ? (schema.unwrap() as z.ZodTypeAny) : schema;
  const path = prefix.join(".");
  if (prefix.length > 0 && (byKey.has(path) || !(inner instanceof z.ZodObject))) return out.set(path, inner);
  for (const [name, child] of Object.entries((inner as z.ZodObject<z.ZodRawShape>).shape)) {
    for (const [key, leaf] of leaves(child as z.ZodTypeAny, [...prefix, name])) out.set(key, leaf);
  }
  return out;
}

describe("fluxNodeOverridesShape and the settings registry", () => {
  it("has as leaves exactly the registry's `overrides` keys, each validated by its entry's own schema, settable at all seven layers", () => {
    const shape = leaves(fluxNodeOverridesShape);
    expect([...shape.keys()].sort()).toEqual(SETTINGS_REGISTRY.filter((definition) => definition.carrier === "overrides").map((definition) => definition.key).sort());
    for (const [key, schema] of shape) {
      expect(schema, key).toBe(byKey.get(key)?.schema);
      expect(byKey.get(key)?.layers, key).toEqual(SETTING_LAYERS);
    }
  });

  it("keeps every override a FluxNode had before the registry, at the same path", () => {
    const shape = leaves(fluxNodeOverridesShape);
    for (const key of [
      "prompts",
      "judgeCriteria",
      "tools",
      "models.explore",
      "models.judge",
      "models.repair",
      "deadlines.llmCallMs",
      "deadlines.actionTimeoutMs",
      "deadlines.judgeMs",
      "deadlines.personWaitMs",
      "deadlines.modelSilence.baseMs",
      "deadlines.modelSilence.capMs",
      "retryWaits.backoffMs",
      "retryWaits.perNodeMs",
      "retryWaits.perRunMs",
      "pace.minStepGapMs",
      "predictionPolicy.minConfidence",
      "predictionPolicy.minObservations",
      "predictionPolicy.ewmaAlpha",
      "predictionPolicy.decayOnMiss",
      "predictionPolicy.prepMinConfidence",
      "predictionPolicy.maxEntries",
      "predictionPolicy.ttlMs",
      "predictionPolicy.allowInExplore",
      "repeatPolicy.mode",
      "repeatPolicy.exactRepeatLimit",
      "repeatPolicy.nearRepeatAt",
      "repeatPolicy.sameSuccessAt",
      "repeatPolicy.sameActAt",
      "repeatPolicy.singleCycleAt",
      "repeatPolicy.noProgressWindow",
      "repeatPolicy.refusalsBeforeChange",
      "repeatPolicy.allowSameViewActionRepeat"
    ]) {
      expect(shape.has(key), key).toBe(true);
    }
  });
});
