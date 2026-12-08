import { serverPanelSettings } from "fluxiq/settings";
import type { PanelPreset } from "./panel-presets";
import { resolvePanelPreset } from "./resolve-panel-preset";

/**
 * The panel's preset as the server itself reads it: Core's default and the self-hoster's settings file
 * (`panel.preset`), with no workspace. For a caller that cannot reach a workspace's storage and cannot wait
 * (the request middleware); `effectivePanelPreset` in `../server` adds the workspace's own value. Throws on an unknown preset.
 */
export function currentPanelPreset(): PanelPreset {
  return resolvePanelPreset(serverPanelSettings(process.env).preset.value);
}
