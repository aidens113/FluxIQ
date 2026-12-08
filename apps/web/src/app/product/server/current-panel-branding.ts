import { getPlatformRegistry, panelBranding, applyPanelBrandSettings, type PanelBranding } from "fluxiq/platform/panel";
import { accentTokens } from "./accent-tokens";
import { currentPanelSettings } from "./current-panel-settings";
import { ensurePlatformModulesLoaded } from "./ensure-platform-modules-loaded";

/**
 * The panel's branding for this request: stock FluxIQ's, the registered product's over it, and the branding settings
 * (`panel.brand.*`, the workspace's over the settings file's) over that, with its accent on the panel's own tokens. Server only.
 */
export async function currentPanelBranding(): Promise<PanelBranding> {
  await ensurePlatformModulesLoaded();
  const branding = applyPanelBrandSettings(panelBranding(getPlatformRegistry().product()), (await currentPanelSettings()).brand);
  return { ...branding, style: accentTokens(branding.style) };
}
