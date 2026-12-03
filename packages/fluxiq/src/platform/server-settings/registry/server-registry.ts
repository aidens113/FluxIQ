import type { SettingsRegistry } from "@fluxiq/contracts/settings";
import { serverGatewayTraceSetting } from "./entries/index.ts";

/** The settings of kind `server`: read once when the server starts, from Core's default and the settings file only. */
export const SERVER_SETTINGS_REGISTRY: SettingsRegistry = Object.freeze([serverGatewayTraceSetting]);
