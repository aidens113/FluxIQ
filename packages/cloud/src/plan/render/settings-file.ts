import type { CloudConfig } from "../../config/index.ts";

/** The deployment's fluxiq.settings.json, or null when its config sets none. Core checks its values when it starts. */
export function renderSettingsFile(config: CloudConfig): string | null {
  if (config.settings === null) return null;
  return `${JSON.stringify({ $schema: "https://getfluxiq.com/schemas/fluxiq.settings.json", version: 1, settings: config.settings }, null, 2)}\n`;
}
