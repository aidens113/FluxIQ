import { loadServerSettingsFile } from "./load.ts";
import { serverSettingsFileNamed } from "./named.ts";
import type { ServerSettingsFile } from "./types.ts";

/** The settings file a host was given by flag or variable, loaded and checked; `undefined` when it was given none. */
export function loadNamedServerSettings(input: { flag?: string | undefined; env: Readonly<Record<string, string | undefined>> }): ServerSettingsFile | undefined {
  const named = serverSettingsFileNamed(input);
  return named === undefined ? undefined : loadServerSettingsFile(named);
}
