// The offline pair's view of the caller's layers for one attempt (`framework/settings/caller-layers.ts`):
// plain values per layer. Kept until E4 moves its callers.

import { SettingsCallerFrame } from "../../../settings/index.ts";
import type { AutomationStudioOfflineSettingsLayers } from "./layers.ts";
import { wrapOfflineLayers } from "./wrap-layers.ts";

type CallerLayers = Pick<AutomationStudioOfflineSettingsLayers, "client" | "fluxnode" | "run">;

export const AutomationStudioOfflineSettingsCallerLayers = Object.freeze({
  /** Runs `work` with these layers; an inner frame replaces an outer one for its own work. */
  within<T>(layers: CallerLayers, work: () => Promise<T>): Promise<T> {
    return SettingsCallerFrame.within(wrapOfflineLayers(layers), work);
  }
});
