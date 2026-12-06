import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const roots: string[] = [];

/** Writes a temporary `fluxiq.settings.json` setting `server.llmStepLogDir` outside the step log directory itself. */
export function stepLogSettingsEnv(directory: string): { FLUXIQ_SETTINGS_FILE: string } {
  const root = mkdtempSync(path.join(tmpdir(), "fluxiq-step-settings-"));
  roots.push(root);
  const file = path.join(root, "fluxiq.settings.json");
  writeFileSync(file, JSON.stringify({ version: 1, settings: { server: { llmStepLogDir: directory } } }));
  return { FLUXIQ_SETTINGS_FILE: file };
}

/** Removes temporary settings files written by `stepLogSettingsEnv`. */
export function cleanupStepLogSettingsEnvs(): void {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}
