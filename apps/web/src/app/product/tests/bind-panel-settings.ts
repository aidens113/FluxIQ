import { bindServerSettings } from "fluxiq";

/** Gives the process the server layer a settings file would: these values, as read from `fluxiq.settings.json`. */
export function bindPanelSettings(values: Record<string, unknown>): void {
  bindServerSettings({ values, from: "fluxiq.settings.json" });
}

/** Forgets the bound layer, so each test starts from Core's defaults. */
export function unbindPanelSettings(): void {
  bindServerSettings({});
}
