import { activeServerSettings, serverSetting, type ServerSettingsLayer } from "fluxiq";

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The manager's bounds from the server settings layer: `server.workspaces.idleMs`
 * (how long an unused workspace stays open) and `server.workspaces.cacheMax` (how
 * many stay open at most). Unset leaves the manager's defaults; a value that is
 * not a positive whole number refuses, so a typo never silently becomes the
 * default.
 */
export function workspaceManagerLimits(
  envOrServer: Env | ServerSettingsLayer = process.env,
  explicitServer?: ServerSettingsLayer
): { idleMs?: number; cacheMax?: number } {
  const server = activeServerSettings(envOrServer, explicitServer);
  const idleMs = positiveWholeNumber(server, "server.workspaces.idleMs");
  const cacheMax = positiveWholeNumber(server, "server.workspaces.cacheMax");
  return { ...(idleMs === undefined ? {} : { idleMs }), ...(cacheMax === undefined ? {} : { cacheMax }) };
}

function positiveWholeNumber(server: ServerSettingsLayer, key: string): number | undefined {
  const raw = serverSetting<unknown>(key, server);
  if (raw === undefined) return undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw) || !Number.isSafeInteger(raw) || raw <= 0) {
    throw new Error(`${key} must be a positive whole number when provided.`);
  }
  return raw;
}
