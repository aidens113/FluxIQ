import { resolveSettings } from "@fluxiq/contracts/settings";
import type { ResolvedSettings, SettingsSourceValues } from "@fluxiq/contracts/settings";
import { SERVER_FILE_REGISTRY } from "./registry/index.ts";

/** Every setting as the server itself reads it at start: the file's values over Core's defaults, with no panel, client, FluxNode or run. */
export function resolveServerSettings(server: SettingsSourceValues | undefined): ResolvedSettings {
  return resolveSettings({ registry: SERVER_FILE_REGISTRY, layers: { server } });
}
