// The offline pair's resolver (t1114, I-7; user, 2026-11-30: "users SHOULD be able to turn off both
// exploration/repair recordings & the offline engine if they want, but its ON by default"), now the
// general settings resolver read for two keys (`framework/settings/`, settings plan E2). Kept until
// E4 moves its callers and deletes this directory.

import { SETTINGS_REGISTRY, resolveSettings } from "@fluxiq/contracts/settings";
import type { AutomationStudioOfflineSettingsResolved } from "../flow-recordings/index.ts";
import type { AutomationStudioOfflineSettingsLayers } from "./layers.ts";
import { offlinePairOf } from "./pair.ts";
import { wrapOfflineLayers } from "./wrap-layers.ts";

/** Each setting's value and the layer that set it; `default` (on) where no layer says anything. */
export function resolveAutomationStudioOfflineSettings(layers: AutomationStudioOfflineSettingsLayers): AutomationStudioOfflineSettingsResolved {
  return offlinePairOf(resolveSettings({ registry: SETTINGS_REGISTRY, layers: wrapOfflineLayers(layers) }));
}
