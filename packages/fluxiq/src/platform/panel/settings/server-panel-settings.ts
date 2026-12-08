import { activeServerSettings } from "../../server-settings/layer/index.ts";
import { resolvePanelSettings } from "./resolve-panel-settings.ts";
import type { PanelSettings } from "./types.ts";

/**
 * The panel's settings as the server itself reads them: Core's default and the settings file (`FLUXIQ_SETTINGS_FILE`
 * or the layer the host bound), with no workspace. What a caller that cannot reach a workspace's storage (the
 * request middleware) uses.
 */
export function serverPanelSettings(env?: Readonly<Record<string, string | undefined>>): PanelSettings {
  return resolvePanelSettings({ server: activeServerSettings(env) });
}
