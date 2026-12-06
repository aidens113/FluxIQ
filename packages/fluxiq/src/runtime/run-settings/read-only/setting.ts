import { automationStudioSettingEntry } from "./entry.ts";

/**
 * The effective value of `key`: the current run's frame when there is one, else, outside every run,
 * the server layer over Core's default. `undefined` when nothing set it and Core derives it, and
 * for a key that is not a registered value setting. Edge- and browser-safe.
 */
export function automationStudioSetting<T = unknown>(key: string): T | undefined {
  return automationStudioSettingEntry(key)?.value as T | undefined;
}
