import type { SettingsRegistry } from "@fluxiq/contracts/settings";
import { SERVER_FILE_REGISTRY } from "./file-registry.ts";

/** The settings a settings file may hold: those the server layer sets and whose value is a value, never a record kept elsewhere. */
export const SERVER_FILE_SETTINGS: SettingsRegistry = Object.freeze(
  SERVER_FILE_REGISTRY.filter((definition) => definition.record === undefined && definition.layers.includes("server"))
);
