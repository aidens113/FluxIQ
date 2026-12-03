import type { SettingsSourceValues } from "@fluxiq/contracts/settings";
import { automationStudioServerSettingsBox } from "./store.ts";

/**
 * Sets the server layer (the self-host file's values) that `automationStudioSetting` reads outside
 * a run, for the whole process. A host sets it once when it starts; a later call replaces it.
 */
export function bindAutomationStudioServerSettings(layer: SettingsSourceValues): void {
  automationStudioServerSettingsBox.layer = layer;
}

/** The server layer bound for the process, or an empty one. */
export function automationStudioServerSettings(): SettingsSourceValues {
  return automationStudioServerSettingsBox.layer;
}
