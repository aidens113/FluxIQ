import { SETTINGS_REGISTRY } from "@fluxiq/contracts/settings";
import type { SettingsRegistry } from "@fluxiq/contracts/settings";
import { SERVER_SETTINGS_REGISTRY } from "./server-registry.ts";

/** Every setting there is: the contracts' behaviour and access settings, and the server's own. What a settings file is checked against. */
export const SERVER_FILE_REGISTRY: SettingsRegistry = Object.freeze([...SETTINGS_REGISTRY, ...SERVER_SETTINGS_REGISTRY]);
