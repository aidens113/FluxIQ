import type { AutomationStudioOfflineSettingLayer } from "../flow-recordings/index.ts";
import type { AutomationStudioOfflineSettingValues } from "./values.ts";

/**
 * Every layer above Core's default, each what it says or nothing. Lowest first: the server's
 * own value (given when it was started), the panel's workspace, the panel's project, the client
 * (the SDK connect options' `settings`), the FluxNode's spec options, the run's options.
 */
export type AutomationStudioOfflineSettingsLayers = Partial<Record<Exclude<AutomationStudioOfflineSettingLayer, "default">, AutomationStudioOfflineSettingValues | undefined>>;
