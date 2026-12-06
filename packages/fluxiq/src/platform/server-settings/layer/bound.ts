import type { SettingsSourceValues } from "@fluxiq/contracts/settings";

const SERVER = Symbol.for("fluxiq.automation-studio.run-settings.server");

type ServerBox = { layer: SettingsSourceValues };
type ServerHolder = typeof globalThis & { [SERVER]?: ServerBox };

/** The server layer (from `fluxiq.settings.json`) as every server-only resolver reads it. */
export type ServerSettingsLayer = SettingsSourceValues;

function serverBox(): ServerBox {
  const holder = globalThis as ServerHolder;
  return (holder[SERVER] ??= { layer: {} });
}

/**
 * Sets the process-wide server layer (the self-host file's values), shared across copies of Core
 * via the same global symbol as `runtime/run-settings`. Edge-safe: no Node built-ins.
 */
export function bindServerSettings(layer: ServerSettingsLayer): void {
  serverBox().layer = layer;
}

/** The currently bound process-wide server layer, or an empty one. */
export function boundServerSettings(): ServerSettingsLayer {
  return serverBox().layer;
}
