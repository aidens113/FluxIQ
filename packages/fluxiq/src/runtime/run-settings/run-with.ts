import type { ResolvedSettings } from "@fluxiq/contracts/settings";
import { automationStudioRunSettingsStore } from "./store.ts";

/**
 * Runs `fn` with `resolved` as its run's settings: what `automationStudioSetting` reads anywhere
 * in `fn`'s async chain, and nowhere else. A frame set inside another replaces it whole (a child
 * run never inherits its parent's), so set one around every run.
 */
export function runWithAutomationStudioRunSettings<T>(resolved: ResolvedSettings, fn: () => T): T {
  return automationStudioRunSettingsStore.run(Object.freeze(structuredClone(resolved)), fn);
}
