import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { bindServerSettings, parseServerSettingsFile } from "../../../../platform/server-settings/index.ts";
import { automationStudioLlmStepLogDirectory } from "../directory.ts";

const roots: string[] = [];
afterEach(() => {
  bindServerSettings({});
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("automationStudioLlmStepLogDirectory", () => {
  it("is off by default and ignores legacy FLUXIQ_LLM_STEP_LOG_DIR", () => {
    const abs = mkdtempSync(path.join(os.tmpdir(), "fluxiq-step-log-ignored-"));
    roots.push(abs);
    expect(automationStudioLlmStepLogDirectory({})).toBeUndefined();
    expect(automationStudioLlmStepLogDirectory({ FLUXIQ_LLM_STEP_LOG_DIR: abs })).toBeUndefined();
  });

  it("reads an absolute directory from the settings file layer over default and ignores relative paths", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "fluxiq-step-log-dir-"));
    roots.push(dir);
    const target = path.join(dir, "steps");
    const settingsPath = path.join(dir, "fluxiq.settings.json");
    writeFileSync(settingsPath, JSON.stringify({ version: 1, settings: { server: { llmStepLogDir: target } } }));
    expect(automationStudioLlmStepLogDirectory({ FLUXIQ_SETTINGS_FILE: settingsPath })).toBe(path.normalize(target));

    const layer = parseServerSettingsFile(JSON.stringify({ version: 1, settings: { server: { llmStepLogDir: target } } }), "fluxiq.settings.json").layer;
    expect(automationStudioLlmStepLogDirectory(layer)).toBe(path.normalize(target));

    const relativeLayer = parseServerSettingsFile(JSON.stringify({ version: 1, settings: { server: { llmStepLogDir: "relative/steps" } } }), "fluxiq.settings.json").layer;
    expect(automationStudioLlmStepLogDirectory(relativeLayer)).toBeUndefined();
  });
});
