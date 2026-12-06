import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { bindServerSettings, parseServerSettingsFile } from "fluxiq";
import { afterEach, expect, it } from "vitest";
import { resolveFluxIQModelProvidersEnabled } from "../index";

const roots: string[] = [];
afterEach(() => {
  bindServerSettings({});
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

it("defaults to true and ignores legacy FLUXIQ_MODEL_PROVIDERS_ENABLED", () => {
  expect(resolveFluxIQModelProvidersEnabled({})).toBe(true);
  expect(resolveFluxIQModelProvidersEnabled({ FLUXIQ_MODEL_PROVIDERS_ENABLED: "false" })).toBe(true);
});

it.each([true, false] as const)("resolves provider admission %j from the settings file layer over default", (expected) => {
  const layer = parseServerSettingsFile(JSON.stringify({ version: 1, settings: { server: { modelProvidersEnabled: expected } } }), "fluxiq.settings.json").layer;
  expect(resolveFluxIQModelProvidersEnabled(layer)).toBe(expected);

  const dir = mkdtempSync(path.join(os.tmpdir(), "fluxiq-model-admission-"));
  roots.push(dir);
  const file = path.join(dir, "fluxiq.settings.json");
  writeFileSync(file, JSON.stringify({ version: 1, settings: { server: { modelProvidersEnabled: expected } } }));
  expect(resolveFluxIQModelProvidersEnabled({ FLUXIQ_SETTINGS_FILE: file })).toBe(expected);
});

it.each(["", "0", "1", "FALSE", "off", " true "])("rejects invalid explicit admission %j in a raw server layer", (value) => {
  expect(() => resolveFluxIQModelProvidersEnabled({ values: { "server.modelProvidersEnabled": value } })).toThrow("server.modelProvidersEnabled");
});
