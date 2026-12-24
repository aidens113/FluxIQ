// The settings registry (settings plan, E1): unique well-formed keys, defaults that parse, and access
// entries inside the one switch. That every FluxNode option and override is registered, and their
// schemas written from the entries' own, is held beside those schemas (`fluxnode/spec/tests/
// options-registry.test.ts`, `fluxnode/overrides/tests/shape.test.ts`).
import { describe, expect, it } from "vitest";
import { SETTINGS_ACCESS_LAYERS, SETTINGS_ACCESS_REGISTRY, SETTINGS_BEHAVIOUR_REGISTRY, SETTINGS_REGISTRY, SETTING_KEY_PATTERN, SETTING_LAYERS, SETTING_SCOPES } from "../index.ts";

const byKey = new Map(SETTINGS_REGISTRY.map((definition) => [definition.key, definition]));

describe("the settings registry", () => {
  it("has every key once, each dotted camelCase, none both a key and a group of keys", () => {
    const keys = SETTINGS_REGISTRY.map((definition) => definition.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) {
      expect(key, key).toMatch(SETTING_KEY_PATTERN);
      expect(keys.some((other) => other.startsWith(`${key}.`)), key).toBe(false);
    }
  });

  it("is the behaviour list then the access list, each holding only its kind, and no server-kind entry (the server keeps its own half)", () => {
    expect(SETTINGS_REGISTRY).toEqual([...SETTINGS_BEHAVIOUR_REGISTRY, ...SETTINGS_ACCESS_REGISTRY]);
    for (const definition of SETTINGS_BEHAVIOUR_REGISTRY) expect(definition.kind, definition.key).toBe("behaviour");
    for (const definition of SETTINGS_ACCESS_REGISTRY) expect(definition.kind, definition.key).toBe("access");
  });

  it("parses every default with its own schema, and says how Core derives each default it leaves undefined", () => {
    for (const definition of SETTINGS_REGISTRY) {
      if (definition.default === undefined) {
        expect(definition.derivedDefault, definition.key).toMatch(/\S/u);
      } else {
        const parsed = definition.schema.safeParse(definition.default);
        expect(parsed.success, definition.key).toBe(true);
        if (parsed.success) expect(parsed.data, definition.key).toEqual(definition.default);
      }
      expect(definition.description, definition.key).toMatch(/\S/u);
    }
  });

  it("lists layers in order, each a known layer, always with Core's default", () => {
    for (const definition of SETTINGS_REGISTRY) {
      expect(definition.layers[0], definition.key).toBe("default");
      const positions = definition.layers.map((layer) => SETTING_LAYERS.indexOf(layer));
      expect(positions.every((position) => position >= 0), definition.key).toBe(true);
      expect([...positions].sort((a, b) => a - b), definition.key).toEqual(positions);
      expect(new Set(definition.layers).size, definition.key).toBe(definition.layers.length);
    }
  });

  it("keeps every access entry within SETTINGS_ACCESS_LAYERS, which never reaches a client, a FluxNode or a run", () => {
    expect(SETTINGS_ACCESS_LAYERS).toEqual(["default", "server", "workspace", "project"]);
    for (const definition of SETTINGS_REGISTRY.filter((entry) => entry.kind === "access")) {
      for (const layer of definition.layers) expect(SETTINGS_ACCESS_LAYERS, `${definition.key} at ${layer}`).toContain(layer);
    }
  });

  it("lets every option and override be set at all seven layers, as the user's rule asks", () => {
    for (const definition of SETTINGS_REGISTRY.filter((entry) => entry.carrier === "options" || entry.carrier === "overrides")) {
      expect(definition.layers, definition.key).toEqual(SETTING_LAYERS);
    }
  });

  it("merges by id only maps, takes the lowest only of numbers, and falls back only to a registered key without a loop", () => {
    for (const definition of SETTINGS_REGISTRY) {
      if (definition.merge === "entries") expect(definition.schema.safeParse({}).success, definition.key).toBe(true);
      if (definition.merge === "lowest") expect(definition.schema.safeParse(1).success && !definition.schema.safeParse("1").success, definition.key).toBe(true);
      const seen = new Set<string>([definition.key]);
      for (let next = definition.fallback; next !== undefined; next = byKey.get(next)?.fallback) {
        expect(byKey.has(next), `${definition.key} falls back to ${next}`).toBe(true);
        expect(seen.has(next), `${definition.key} loops at ${next}`).toBe(false);
        seen.add(next);
      }
    }
    expect(SETTINGS_REGISTRY.filter((entry) => entry.merge === "entries").map((entry) => entry.key).sort()).toEqual(["prompts", "tools"]);
    expect(SETTINGS_REGISTRY.filter((entry) => entry.merge === "lowest").map((entry) => entry.key)).toEqual(["budgetCeilingUsd"]);
  });

  it("reads a scope only inside a layer the key may be set at", () => {
    for (const definition of SETTINGS_REGISTRY) {
      for (const scope of definition.scopes ?? []) {
        const home = SETTING_SCOPES.find((entry) => entry.scope === scope)?.layer;
        expect(home !== undefined && definition.layers.includes(home), `${definition.key} per ${scope}`).toBe(true);
      }
    }
  });

  it("keeps pointer entries as access records that no request carries and no value satisfies", () => {
    const pointers = SETTINGS_REGISTRY.filter((entry) => entry.record !== undefined);
    expect(pointers.map((entry) => entry.key).sort()).toEqual(["iam.policies", "models.keyChoice", "models.keys", "tenancy.isolation"]);
    for (const definition of pointers) {
      expect(definition.kind, definition.key).toBe("access");
      expect(definition.carrier, definition.key).toBe("none");
      expect(definition.schema.safeParse("anything").success, definition.key).toBe(false);
    }
  });

  it("keeps today's defaults: retries 3, budget $0.25 per task, judge and mode auto, both offline switches on, 20 s per model call, the person waits 10 minutes, ask when asked", () => {
    const value = (key: string): unknown => byKey.get(key)?.default;
    expect(value("retries")).toBe(3);
    expect(value("budgetUsd")).toBe(0.25);
    expect(value("judge")).toBe("auto");
    expect(value("mode")).toBe("auto");
    expect(value("recordings")).toBe(true);
    expect(value("offlineEngine")).toBe(true);
    expect(value("prediction")).toBe("off");
    expect(value("reasoner")).toBe("llm");
    expect(value("teacherOnGap")).toBe("auto");
    expect(value("predictionPolicy.minConfidence")).toBe(0.85);
    expect(value("predictionPolicy.minObservations")).toBe(5);
    expect(value("predictionPolicy.ewmaAlpha")).toBe(0.25);
    expect(value("predictionPolicy.decayOnMiss")).toBe(0.5);
    expect(value("predictionPolicy.prepMinConfidence")).toBe(0.4);
    expect(value("predictionPolicy.maxEntries")).toBe(1_000);
    expect(value("predictionPolicy.ttlMs")).toBe(604_800_000);
    expect(value("predictionPolicy.allowInExplore")).toBe(false);
    expect(value("repeatPolicy.mode")).toBe("strict");
    expect(value("repeatPolicy.exactRepeatLimit")).toBe(1);
    expect(value("repeatPolicy.nearRepeatAt")).toBe(2);
    expect(value("repeatPolicy.sameSuccessAt")).toBe(3);
    expect(value("repeatPolicy.sameActAt")).toBe(2);
    expect(value("repeatPolicy.singleCycleAt")).toBe(3);
    expect(value("repeatPolicy.noProgressWindow")).toBe(12);
    expect(value("repeatPolicy.refusalsBeforeChange")).toBe(3);
    expect(value("repeatPolicy.allowSameViewActionRepeat")).toBe(false);
    expect(value("deadlines.llmCallMs")).toBe(20_000);
    expect(value("deadlines.actionTimeoutMs")).toBe(30_000);
    expect(value("deadlines.personWaitMs")).toBe(600_000);
    expect(value("deadlines.modelSilence.baseMs")).toBe(5_000);
    expect(value("deadlines.modelSilence.capMs")).toBe(60_000);
    expect(value("retryWaits.backoffMs")).toEqual([250, 1_000, 2_000]);
    expect(value("assistant.allowanceUsd")).toBe(0.5);
    expect(value("permissions.askAtStart")).toBe("when-asked");
    expect(value("server.signup")).toBe("off");
    expect(value("server.profile")).toBe("local");
    expect(value("server.modelProvidersEnabled")).toBe(true);
    for (const key of ["model", "timeoutMs", "humanness", "budgetCeilingUsd", "deadlines.judgeMs", "retryWaits.perNodeMs", "retryWaits.perRunMs", "pace.minStepGapMs"]) expect(value(key), key).toBeUndefined();
  });
});
