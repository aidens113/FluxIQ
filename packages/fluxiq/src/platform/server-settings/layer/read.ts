import type { ResolvedSettings } from "@fluxiq/contracts/settings";
import { resolveServerSettings } from "../resolve.ts";
import { boundServerSettings, type ServerSettingsLayer } from "./bound.ts";

const CACHE = new WeakMap<ServerSettingsLayer, ResolvedSettings>();

/** Cached resolution of every setting (contracts + server-only) for `server` over Core's defaults. */
export function resolvedServerSettings(server?: ServerSettingsLayer): ResolvedSettings {
  const layer = server ?? boundServerSettings();
  let resolved = CACHE.get(layer);
  if (resolved === undefined) {
    resolved = resolveServerSettings(layer);
    CACHE.set(layer, resolved);
  }
  return resolved;
}

/** Reads one resolved setting value from `server` (or the bound process server layer) over Core's defaults. */
export function serverSetting<T = unknown>(key: string, server?: ServerSettingsLayer): T | undefined {
  return resolvedServerSettings(server)[key]?.value as T | undefined;
}
