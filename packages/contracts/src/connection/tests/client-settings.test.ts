// The client settings layer (I-7, settings plan E1): every behaviour setting a client may set, in
// the nested shape of a FluxNode's options and overrides; access, server-file-only and panel-only
// settings refused by name.
import { describe, expect, it } from "vitest";
import { fluxIQClientSettingsSchema } from "../index.ts";

function codesOf(value: unknown): string[] {
  const parsed = fluxIQClientSettingsSchema.safeParse(value);
  return parsed.success ? [] : parsed.error.issues.map((issue) => `${issue.path.join(".")} ${String((issue as { params?: { code?: string } }).params?.code)}`);
}

describe("fluxIQClientSettingsSchema", () => {
  it("takes either offline switch, both, or neither", () => {
    for (const settings of [{}, { recordings: false }, { offlineEngine: true }, { recordings: true, offlineEngine: false }]) {
      expect(fluxIQClientSettingsSchema.safeParse(settings).success, JSON.stringify(settings)).toBe(true);
    }
  });

  it("takes any other behaviour setting a client may set, in the nested shape, and hands it back as written", () => {
    const settings = {
      budgetUsd: 2,
      judge: "always",
      humanness: 50,
      startingHumanness: 20,
      budgetCeilingUsd: 1,
      deadlines: { llmCallMs: 30_000, modelSilence: { capMs: 90_000 } },
      prompts: { "explorer.role.task": { mode: "append", text: "Prefer the newest." } },
      models: { explore: "claude-haiku-5-5" }
    };
    const parsed = fluxIQClientSettingsSchema.safeParse(settings);
    expect(parsed.success && parsed.data).toEqual(settings);
  });

  it("refuses a value that does not fit, an unknown key, and a setting a client may not set, each by name", () => {
    expect(codesOf({ recordings: "off" })).toEqual(["recordings settings.invalid"]);
    expect(codesOf({ colour: "blue" })).toEqual(["colour settings.unknown"]);
    expect(codesOf({ permissions: { askAtStart: "always" } })).toEqual(["permissions.askAtStart settings.not_at_layer"]);
    expect(codesOf({ server: { signup: "open" } })).toEqual(["server.signup settings.not_at_layer"]);
    expect(codesOf({ assistant: { allowanceUsd: 3 } })).toEqual(["assistant.allowanceUsd settings.not_at_layer"]);
  });

  it("gives override text the overrides' named refusals", () => {
    expect(codesOf({ prompts: { "core.output_rules": { mode: "replace", text: "x" } } })).toEqual(["prompts.core.output_rules overrides.section_locked"]);
  });
});
