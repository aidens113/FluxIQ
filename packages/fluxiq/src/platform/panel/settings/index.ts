// Barrel for the panel's own settings: the preset it shows and its branding, resolved over Core's default,
// the settings file and the workspace. Edge-safe.
export { PANEL_PRESET_IDS } from "../../server-settings/registry/index.ts";
export { applyPanelBrandSettings } from "./apply-panel-brand-settings.ts";
export { resolvePanelSettings } from "./resolve-panel-settings.ts";
export { serverPanelSettings } from "./server-panel-settings.ts";
export type { PanelSetting, PanelSettings } from "./types.ts";
