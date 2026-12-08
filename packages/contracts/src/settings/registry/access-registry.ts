// The access settings: who may do what. Only the layers in `SETTINGS_ACCESS_LAYERS` may set
// them, and the pointer entries (`record`) name records that stay in their own programs.

import type { SettingsRegistry } from "../definition.ts";
import {
  computeDefaultHeadroomSetting,
  computeDefaultHostReserveSetting,
  computeDefaultQuietPeriodMinutesSetting,
  computeEnrolmentTokenMinutesSetting,
  computeHostCredentialMinutesSetting,
  computeOfflineAfterSecondsSetting,
  computePoolsSetting,
  iamPoliciesSetting,
  modelsKeyChoiceSetting,
  modelsKeysSetting,
  permissionsAskAtStartSetting,
  serverModelProvidersEnabledSetting,
  serverProfileSetting,
  serverSignupSetting,
  tenancyIsolationSetting
} from "./entries/index.ts";

/** Every access setting the contracts declare. Server-only settings (ports, folders, origins) are the server's own registry. */
export const SETTINGS_ACCESS_REGISTRY: SettingsRegistry = Object.freeze([
  permissionsAskAtStartSetting,
  modelsKeyChoiceSetting,
  modelsKeysSetting,
  iamPoliciesSetting,
  tenancyIsolationSetting,
  serverSignupSetting,
  serverProfileSetting,
  serverModelProvidersEnabledSetting,
  computePoolsSetting,
  computeEnrolmentTokenMinutesSetting,
  computeHostCredentialMinutesSetting,
  computeOfflineAfterSecondsSetting,
  computeDefaultHostReserveSetting,
  computeDefaultHeadroomSetting,
  computeDefaultQuietPeriodMinutesSetting
]);
