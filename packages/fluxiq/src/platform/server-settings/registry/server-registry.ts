import type { SettingsRegistry } from "@fluxiq/contracts/settings";
import {
  SERVER_COMPUTE_SETTINGS,
  SERVER_DEPLOYMENT_SETTINGS,
  SERVER_EMAIL_SETTINGS,
  SERVER_ENVIRONMENT_SETTINGS,
  SERVER_GATEWAY_SETTINGS,
  SERVER_PROVISIONING_SETTINGS,
  SERVER_STORAGE_SETTINGS,
  SERVER_WORKSPACE_SETTINGS,
  serverGatewayTraceSetting,
  serverLlmStepLogDirSetting
} from "./entries/index.ts";

/** The settings of kind `server`: read once when the server starts, from Core's default and the settings file only. */
export const SERVER_SETTINGS_REGISTRY: SettingsRegistry = Object.freeze([
  serverGatewayTraceSetting,
  serverLlmStepLogDirSetting,
  ...SERVER_DEPLOYMENT_SETTINGS,
  ...SERVER_GATEWAY_SETTINGS,
  ...SERVER_STORAGE_SETTINGS,
  ...SERVER_WORKSPACE_SETTINGS,
  ...SERVER_EMAIL_SETTINGS,
  ...SERVER_PROVISIONING_SETTINGS,
  ...SERVER_ENVIRONMENT_SETTINGS,
  ...SERVER_COMPUTE_SETTINGS
]);
