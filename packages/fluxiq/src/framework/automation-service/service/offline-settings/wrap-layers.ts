import type { SettingsLayers } from "@fluxiq/contracts/settings";
import type { AutomationStudioOfflineSettingsLayers } from "./layers.ts";

/** The offline pair's layers (plain values per layer) as the settings resolver's layers. */
export function wrapOfflineLayers(layers: AutomationStudioOfflineSettingsLayers): SettingsLayers {
  const out: Record<string, { values: Record<string, unknown> }> = {};
  for (const [layer, values] of Object.entries(layers)) if (values !== undefined) out[layer] = { values: { ...values } };
  return out as SettingsLayers;
}
