import type { ServerSettingsLayer } from "./bound.ts";

const ENV_LOADER = Symbol.for("fluxiq.server-settings.env-loader");

type Env = Readonly<Record<string, string | undefined>>;
type EnvLoader = (env: Env) => ServerSettingsLayer | undefined;
type LoaderHolder = typeof globalThis & { [ENV_LOADER]?: EnvLoader };

/**
 * Registers the Node-side loader that reads `FLUXIQ_SETTINGS_FILE` when a resolver is asked
 * before a host explicitly binds the layer. Kept on `globalThis` so edge-safe callers never
 * import `node:fs`.
 */
export function registerServerSettingsEnvLoader(loader: EnvLoader): void {
  (globalThis as LoaderHolder)[ENV_LOADER] = loader;
}

/** Loads the settings file named by `env.FLUXIQ_SETTINGS_FILE` when a Node loader is registered. */
export function loadServerSettingsFromEnv(env: Env | undefined): ServerSettingsLayer | undefined {
  if (env === undefined) return undefined;
  const loader = (globalThis as LoaderHolder)[ENV_LOADER];
  return loader === undefined ? undefined : loader(env);
}
