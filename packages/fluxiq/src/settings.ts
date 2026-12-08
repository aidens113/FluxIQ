// Settings entry point (`fluxiq/settings`): re-exports the contracts settings registry,
// resolver and validation helpers alongside the server-settings registry and plain problem
// wording so clients and the panel share one source of truth.
export * from "@fluxiq/contracts/settings";
export { PANEL_SETTINGS_REGISTRY, SERVER_FILE_REGISTRY, SERVER_FILE_SETTINGS, SERVER_SETTINGS_REGISTRY } from "./platform/server-settings/registry/index.ts";
export { settingProblem, type ServerSettingsProblem } from "./platform/server-settings/problems/index.ts";
export { PANEL_PRESET_IDS, resolvePanelSettings, serverPanelSettings, type PanelSetting, type PanelSettings } from "./platform/panel/settings/index.ts";
