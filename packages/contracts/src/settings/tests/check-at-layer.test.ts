// The check where a value enters a layer (settings plan, "Validation where each value enters"):
// every problem at once, each by path with a plain message, and nothing a layer may not set
// silently dropped.
import { describe, expect, it } from "vitest";
import { SETTINGS_REGISTRY, checkSettingsAtLayer, flattenSettingsValues, nestSettingsValues, type SettingLayer } from "../index.ts";

function check(layer: Exclude<SettingLayer, "default">, values: unknown, scope?: "flow" | "task" | "person") {
  return checkSettingsAtLayer({ registry: SETTINGS_REGISTRY, layer, values, scope });
}

describe("checkSettingsAtLayer", () => {
  it("takes behaviour settings in the nested shape at every layer and hands them back flat", () => {
    const values = { budgetUsd: 2, judge: "always", deadlines: { llmCallMs: 30_000, modelSilence: { baseMs: 2_000 } }, offlineEngine: true };
    for (const layer of ["server", "workspace", "project", "client", "fluxnode", "run"] as const) {
      expect(check(layer, values), layer).toEqual({ values: { budgetUsd: 2, judge: "always", "deadlines.llmCallMs": 30_000, "deadlines.modelSilence.baseMs": 2_000, offlineEngine: true }, issues: [] });
    }
  });

  it("refuses an access setting below the panel, naming who may set it", () => {
    expect(check("client", { permissions: { askAtStart: "always" } }).issues).toEqual([
      { path: ["permissions", "askAtStart"], code: "settings.not_at_layer", message: "is an access setting: only the server's settings file or the panel can set it." }
    ]);
    expect(check("workspace", { permissions: { askAtStart: "always" } })).toEqual({ values: { "permissions.askAtStart": "always" }, issues: [] });
    expect(check("workspace", { server: { signup: "open" } }).issues).toEqual([
      { path: ["server", "signup"], code: "settings.not_at_layer", message: "is an access setting: only the server's settings file can set it." }
    ]);
    expect(check("server", { server: { signup: "open", profile: "service" } }).issues).toEqual([]);
  });

  it("refuses a behaviour setting at a layer it does not list", () => {
    expect(check("client", { assistant: { allowanceUsd: 2 } }).issues).toEqual([
      { path: ["assistant", "allowanceUsd"], code: "settings.not_at_layer", message: "cannot be set by a client; only the server's settings file or the panel can set it." }
    ]);
  });

  it("refuses a pointer to records as a value", () => {
    expect(check("workspace", { models: { keyChoice: "key-1" } }).issues).toEqual([
      { path: ["models", "keyChoice"], code: "settings.record", message: "is kept as secret keys (Settings, Model keys), never as a value." }
    ]);
  });

  it("refuses a key that does not keep the scope it is written for", () => {
    expect(check("project", { humanness: 40, budgetCeilingUsd: 0.25 }, "flow").issues).toEqual([]);
    expect(check("project", { retries: 5 }, "flow").issues).toEqual([{ path: ["retries"], code: "settings.not_at_layer", message: "is not kept per flow." }]);
    expect(check("workspace", { startingHumanness: 30 }, "person").issues).toEqual([]);
  });

  it("names an unknown key, with the nearest setting when it is a likely typo", () => {
    expect(check("server", { retrys: 4, colour: "blue", deadlines: { llmCalMs: 1_000 } }).issues).toEqual([
      { path: ["retrys"], code: "settings.unknown", message: "is not a setting. Did you mean retries?" },
      { path: ["colour"], code: "settings.unknown", message: "is not a setting." },
      { path: ["deadlines", "llmCalMs"], code: "settings.unknown", message: "is not a setting. Did you mean deadlines.llmCallMs?" }
    ]);
  });

  it("reports every invalid value at once with the schema's own message, and keeps the valid ones", () => {
    const result = check("server", { deadlines: { llmCallMs: 90_000 }, judge: "sometimes", budgetUsd: 3, retryWaits: 5 });
    expect(result.values).toEqual({ budgetUsd: 3 });
    expect(result.issues.map((issue) => [issue.path.join("."), issue.code])).toEqual([
      ["retryWaits", "settings.invalid"],
      ["deadlines.llmCallMs", "settings.invalid"],
      ["judge", "settings.invalid"]
    ]);
    expect(result.issues[1]?.message).toMatch(/45000/u);
  });

  it("applies the overrides' named refusals to override text at every layer", () => {
    const result = check("server", { prompts: { "core.output_rules": { mode: "append", text: "more" }, "explorer.role.task": { mode: "append", text: "fine" } }, budgetUsd: 1 });
    expect(result.issues).toEqual([{ path: ["prompts", "core.output_rules"], code: "overrides.section_locked", message: expect.stringMatching(/locked/u) as unknown as string }]);
    expect(result.values).toEqual({ budgetUsd: 1 });
  });

  it("refuses something that is not an object of settings", () => {
    expect(check("client", ["retries"]).issues).toEqual([{ path: [], code: "settings.invalid", message: "Settings are an object of setting names and their values." }]);
  });
});

describe("flattenSettingsValues and nestSettingsValues", () => {
  it("round-trip the nested shape, keeping a registered map whole", () => {
    const nested = { prompts: { "explorer.role.task": { mode: "append", text: "x" } }, deadlines: { modelSilence: { capMs: 9_000 } }, retries: 4 };
    const flat = flattenSettingsValues(SETTINGS_REGISTRY, nested);
    expect(flat).toEqual({ values: { prompts: nested.prompts, "deadlines.modelSilence.capMs": 9_000, retries: 4 }, unknown: [], notGroups: [] });
    expect(nestSettingsValues(flat.values)).toEqual(nested);
  });
});
