// A run's settings (settings plan, Provenance): every effective value with its layer, carried on the result.
import { describe, expect, it } from "vitest";
import { SETTINGS_REGISTRY, resolveSettings } from "../../../settings/index.ts";
import { fluxNodeRunSettingsSchema, parseFluxNodeRunResult } from "../index.ts";

const ACHIEVED = {
  runId: "run_1",
  name: "market.cheapest-listings",
  flowId: "flow_9",
  flowPath: "market/cheapest-listings",
  status: "achieved",
  verdict: { label: "confirmed", by: "check" },
  path: "replayed",
  cost: { calls: 0, tokens: 0, usd: 0 },
  timings: { startedAt: 1_000, endedAt: 4_000, durationMs: 3_000 }
};

describe("fluxNodeRunSettingsSchema", () => {
  it("records what the resolver returns, once undefined values are dropped as JSON drops them", () => {
    const resolved = resolveSettings({
      registry: SETTINGS_REGISTRY,
      layers: { server: { values: { budgetCeilingUsd: 0.1 }, from: "fluxiq.settings.json" }, client: { values: { startingHumanness: 30 } }, fluxnode: { values: { prompts: { "explorer.role.task": { mode: "append", text: "x" } } } } }
    });
    const recorded = JSON.parse(JSON.stringify(resolved)) as unknown;
    expect(fluxNodeRunSettingsSchema.safeParse(recorded).success).toBe(true);
  });

  it("takes an applied value with its reason, and refuses an unknown layer or a malformed key", () => {
    expect(fluxNodeRunSettingsSchema.safeParse({ retries: { value: 3, setBy: "run", applied: { value: 3, why: "Retries are at least 3." } } }).success).toBe(true);
    expect(fluxNodeRunSettingsSchema.safeParse({ retries: { value: 3, setBy: "panel" } }).success).toBe(false);
    expect(fluxNodeRunSettingsSchema.safeParse({ "Not A Key": { value: 3, setBy: "run" } }).success).toBe(false);
  });

  it("rides on a run result, optionally", () => {
    expect(parseFluxNodeRunResult(ACHIEVED).ok).toBe(true);
    expect(parseFluxNodeRunResult({ ...ACHIEVED, settings: { budgetUsd: { value: 5, setBy: "default" }, judge: { value: "always", setBy: "server", from: "fluxiq.settings.json" } } }).ok).toBe(true);
    expect(parseFluxNodeRunResult({ ...ACHIEVED, settings: { budgetUsd: { value: 5 } } }).ok).toBe(false);
  });
});
