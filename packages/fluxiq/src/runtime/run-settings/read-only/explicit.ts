import { automationStudioSettingEntry } from "./entry.ts";

/**
 * The effective value of `key` only when some layer above Core's default set it (`setBy !==
 * "default"`), else `undefined`. Edge- and browser-safe.
 */
export function automationStudioExplicitSetting<T = unknown>(key: string): T | undefined {
  const entry = automationStudioSettingEntry(key);
  return entry !== undefined && entry.setBy !== "default" ? (entry.value as T | undefined) : undefined;
}
