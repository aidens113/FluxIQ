import type { SettingsSourceValues } from "@fluxiq/contracts/settings";

/**
 * A settings file, read and checked:
 * - `path`: where it is, absolute;
 * - `count`: how many values it sets;
 * - `layer`: its values as the server layer, `from` naming the file by its name alone (a run's
 *   record reaches clients, and the server's folders are not theirs to see).
 */
export type ServerSettingsFile = { readonly path: string; readonly count: number; readonly layer: SettingsSourceValues };
