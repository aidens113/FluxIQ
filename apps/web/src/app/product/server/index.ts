// Barrel for the server side of product branding: loads host modules and reads the registry and the panel's settings.
export { ensurePlatformModulesLoaded, resetPlatformModulesLoadedForTests } from "./ensure-platform-modules-loaded";
export { currentPanelBranding } from "./current-panel-branding";
export { currentPanelSettings } from "./current-panel-settings";
export { effectivePanelPreset } from "./effective-panel-preset";
export { panelActionsAllowed } from "./panel-actions-allowed";
export { panelSettingsTools } from "./panel-settings-tools";
export { OnboardingCards } from "./OnboardingCards";
export { accentTokens } from "./accent-tokens";
