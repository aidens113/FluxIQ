// The one resolver of the two offline settings (t1114, I-7; user, 2026-11-30: "users SHOULD be able
// to turn off both exploration/repair recordings & the offline engine if they want, but its ON by
// default"). Each setting is decided by the highest layer that says anything about it, and is on
// when none does. Nothing else -- no environment variable, authoring mode or code path -- turns
// either off. Phase E absorbs this into a general settings registry.

import type { AutomationStudioOfflineSettingLayer, AutomationStudioOfflineSettingsResolved } from "../flow-recordings/index.ts";
import type { AutomationStudioOfflineSettingsLayers } from "./layers.ts";

/** Lowest first, above Core's default. */
const ORDER: readonly Exclude<AutomationStudioOfflineSettingLayer, "default">[] = Object.freeze(["server", "workspace", "project", "client", "fluxnode", "run"]);

/** Each setting's value and the layer that set it; `default` (on) where no layer says anything. */
export function resolveAutomationStudioOfflineSettings(layers: AutomationStudioOfflineSettingsLayers): AutomationStudioOfflineSettingsResolved {
  return { recordings: decided(layers, "recordings"), offlineEngine: decided(layers, "offlineEngine") };
}

function decided(layers: AutomationStudioOfflineSettingsLayers, setting: "recordings" | "offlineEngine"): { value: boolean; setBy: AutomationStudioOfflineSettingLayer } {
  let chosen: { value: boolean; setBy: AutomationStudioOfflineSettingLayer } = { value: true, setBy: "default" };
  for (const layer of ORDER) {
    const value = layers[layer]?.[setting];
    if (typeof value === "boolean") chosen = { value, setBy: layer };
  }
  return chosen;
}
