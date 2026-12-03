import { SETTINGS_REGISTRY, nestSettingsValues } from "@fluxiq/contracts/settings";
import { describe, expect, it } from "vitest";
import { parseServerSettingsFile } from "../../file/index.ts";
import { SERVER_FILE_REGISTRY, SERVER_FILE_SETTINGS, SERVER_SETTINGS_REGISTRY } from "../index.ts";

/** A good value for each setting a file may hold, unlike its default. */
const VALUES: Record<string, unknown> = {
  retries: 5, judge: "always", budgetUsd: 2, model: "claude-haiku-5-5", mode: "explore", timeoutMs: 60_000, humanness: 20, recordings: false, offlineEngine: false,
  budgetCeilingUsd: 3, startingHumanness: 10, prompts: { "explorer.role.rows": { mode: "default" } }, judgeCriteria: ["Every row has a price."], tools: {},
  "models.explore": "claude-sonnet-5-5", "models.judge": "claude-sonnet-5-5", "models.repair": "claude-sonnet-5-5",
  "deadlines.llmCallMs": 30_000, "deadlines.judgeMs": 30_000, "deadlines.personWaitMs": 60_000, "deadlines.modelSilence.baseMs": 2_000, "deadlines.modelSilence.capMs": 30_000,
  "retryWaits.backoffMs": [100, 200], "retryWaits.perNodeMs": 10_000, "retryWaits.perRunMs": 100_000, "pace.minStepGapMs": 500, "assistant.allowanceUsd": 1,
  "permissions.askAtStart": "always", "server.signup": "open", "server.profile": "self-hosted", "server.modelProvidersEnabled": false, "server.gatewayTrace": true
};

describe("the settings a settings file may hold", () => {
  it("are every registered setting the server layer sets, but the pointers to records", () => {
    expect(SERVER_FILE_SETTINGS.map(({ key }) => key).sort()).toEqual(SERVER_FILE_REGISTRY.filter(({ layers, record }) => layers.includes("server") && record === undefined).map(({ key }) => key).sort());
    expect(Object.keys(VALUES).sort()).toEqual(SERVER_FILE_SETTINGS.map(({ key }) => key).sort());
  });

  it("are each accepted", () => {
    for (const { key } of SERVER_FILE_SETTINGS) {
      const file = parseServerSettingsFile(JSON.stringify({ version: 1, settings: nestSettingsValues({ [key]: VALUES[key] }) }), "fluxiq.settings.json");
      expect(file.layer.values).toEqual({ [key]: VALUES[key] });
    }
  });

  it("are accepted together", () => {
    const file = parseServerSettingsFile(JSON.stringify({ version: 1, settings: nestSettingsValues(VALUES) }), "fluxiq.settings.json");
    expect(file.count).toBe(SERVER_FILE_SETTINGS.length);
    expect(file.layer.values).toEqual(VALUES);
  });
});

describe("the server's own settings", () => {
  it("are of kind server, set by Core's default and the file only, under server.*, and share no key with the contracts' registry", () => {
    const contracts = new Set(SETTINGS_REGISTRY.map(({ key }) => key));
    for (const definition of SERVER_SETTINGS_REGISTRY) {
      expect(definition).toMatchObject({ kind: "server", layers: ["default", "server"], carrier: "none" });
      expect(definition.key).toMatch(/^server\./u);
      expect(contracts.has(definition.key)).toBe(false);
      expect(definition.schema.safeParse(definition.default).success).toBe(true);
    }
  });
});
