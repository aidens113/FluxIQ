import { boundServerSettings, type ServerSettingsLayer } from "./bound.ts";
import { loadServerSettingsFromEnv } from "./env-loader.ts";

type Env = Readonly<Record<string, string | undefined>>;

/** Whether `value` is a `ServerSettingsLayer` (`{ values: { ... } }`), as opposed to an environment map. */
export function isServerSettingsLayer(value: unknown): value is ServerSettingsLayer {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { values?: unknown };
  return typeof candidate.values === "object" && candidate.values !== null && !Array.isArray(candidate.values);
}

function hasBoundSettings(layer: ServerSettingsLayer): boolean {
  return layer.from !== undefined || (layer.values !== undefined && Object.keys(layer.values).length > 0);
}

/**
 * Resolves the server layer to read from: an explicit layer wins, else the process's bound
 * layer, else the file named by `FLUXIQ_SETTINGS_FILE` in `env`, else empty (Core defaults).
 */
export function activeServerSettings(input?: Env | ServerSettingsLayer, explicit?: ServerSettingsLayer): ServerSettingsLayer {
  if (explicit !== undefined) return explicit;
  if (isServerSettingsLayer(input)) return input;
  const bound = boundServerSettings();
  if (hasBoundSettings(bound)) return bound;
  return loadServerSettingsFromEnv(input) ?? {};
}
