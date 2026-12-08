import { resolveSettings, type SettingsFlatValues, type SettingsSourceValues } from "@fluxiq/contracts/settings";
import { PANEL_SETTINGS_REGISTRY } from "../../server-settings/registry/index.ts";
import type { PanelSetting, PanelSettings } from "./types.ts";

/**
 * The panel's settings over the standing order, lowest first: Core's default, the self-hoster's settings file
 * (`server`), the panel's workspace. A client, a FluxNode or a run never sets them. Pure and edge-safe; values are
 * assumed checked where they entered (the file's loader, the panel's settings route).
 */
export function resolvePanelSettings(layers: { server?: SettingsSourceValues | undefined; workspace?: SettingsFlatValues | undefined } = {}): PanelSettings {
  const resolved = resolveSettings({
    registry: PANEL_SETTINGS_REGISTRY,
    layers: { server: layers.server, workspace: layers.workspace === undefined ? undefined : { values: layers.workspace } }
  });
  const of = <T>(key: string): PanelSetting<T> => {
    const entry = resolved[key];
    return { value: entry?.value as T, setBy: entry?.setBy ?? "default", ...(entry?.from === undefined ? {} : { from: entry.from }) };
  };
  return { preset: of<string>("panel.preset"), brand: { name: of("panel.brand.name"), logo: of("panel.brand.logo"), accent: of("panel.brand.accent") } };
}
