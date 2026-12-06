import { activeServerSettings, serverSetting, type ServerSettingsLayer } from "fluxiq";

type Env = Readonly<Record<string, string | undefined>>;

/** Provider admission (`server.modelProvidersEnabled`) is resolved from the server settings layer before constructing any web host instance. */
export function resolveFluxIQModelProvidersEnabled(envOrServer: Env | ServerSettingsLayer = process.env, explicitServer?: ServerSettingsLayer): boolean {
  const value = serverSetting<unknown>("server.modelProvidersEnabled", activeServerSettings(envOrServer, explicitServer));
  if (value === undefined) return true;
  if (typeof value === "boolean") return value;
  throw new Error("server.modelProvidersEnabled must be true or false when provided.");
}
