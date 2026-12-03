import { SETTINGS_REGISTRY, resolveSettings } from "@fluxiq/contracts/settings";
import type { ResolvedSettings, SettingsSourceValues } from "@fluxiq/contracts/settings";
import { automationStudioRunSettings } from "./read.ts";
import { automationStudioServerSettings } from "./server-layer.ts";

/** The server layer over the defaults, resolved once per bound layer. */
const OUTSIDE_A_RUN = new WeakMap<SettingsSourceValues, ResolvedSettings>();

/**
 * The effective value of `key`: the current run's frame when there is one, else, outside every run,
 * the server layer over Core's default. `undefined` when nothing set it and Core derives it, and
 * for a key that is not a registered value setting.
 */
export function automationStudioSetting<T = unknown>(key: string): T | undefined {
  const frame = automationStudioRunSettings();
  if (frame !== undefined) return frame[key]?.value as T | undefined;
  const server = automationStudioServerSettings();
  let resolved = OUTSIDE_A_RUN.get(server);
  if (resolved === undefined) {
    resolved = resolveSettings({ registry: SETTINGS_REGISTRY, layers: { server } });
    OUTSIDE_A_RUN.set(server, resolved);
  }
  return resolved[key]?.value as T | undefined;
}
