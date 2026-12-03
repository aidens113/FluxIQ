import type { ResolvedSettings } from "@fluxiq/contracts/settings";
import { automationStudioRunSettingsStore } from "./store.ts";

/** The current run's resolved settings, or nothing outside every run that set them. */
export function automationStudioRunSettings(): Readonly<ResolvedSettings> | undefined {
  return automationStudioRunSettingsStore.getStore();
}
