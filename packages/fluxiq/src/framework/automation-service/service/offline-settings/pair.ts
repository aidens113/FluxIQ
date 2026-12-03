import type { ResolvedSettings } from "@fluxiq/contracts/settings";
import type { AutomationStudioOfflineSettingsResolved } from "../flow-recordings/index.ts";

/** The recordings and offline-engine settings out of every resolved setting. Both are booleans the registry defaults on. */
export function offlinePairOf(resolved: ResolvedSettings): AutomationStudioOfflineSettingsResolved {
  return {
    recordings: { value: resolved["recordings"]?.value === true, setBy: resolved["recordings"]?.setBy ?? "default" },
    offlineEngine: { value: resolved["offlineEngine"]?.value === true, setBy: resolved["offlineEngine"]?.setBy ?? "default" }
  };
}
