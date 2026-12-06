import { SETTINGS_REGISTRY, resolveSettings } from "@fluxiq/contracts/settings";
import type { ResolvedSetting, ResolvedSettings, SettingsSourceValues } from "@fluxiq/contracts/settings";

const FRAME = Symbol.for("fluxiq.automation-studio.run-settings");
const SERVER = Symbol.for("fluxiq.automation-studio.run-settings.server");

type FrameReader = { getStore(): Readonly<ResolvedSettings> | undefined };
type ServerBox = { layer: SettingsSourceValues };
type Holder = typeof globalThis & { [FRAME]?: FrameReader; [SERVER]?: ServerBox };

const EMPTY_SERVER: SettingsSourceValues = Object.freeze({});
/** The server layer over the defaults, resolved once per bound layer. */
const OUTSIDE_A_RUN = new WeakMap<SettingsSourceValues, ResolvedSettings>();

/**
 * The effective entry of `key` (value, layer and provenance): the current run's frame when there
 * is one, else, outside every run, the server layer over Core's default. `undefined` for a key
 * that is not a registered value setting. Edge- and browser-safe: imports no Node built-ins.
 */
export function automationStudioSettingEntry(key: string): ResolvedSetting | undefined {
  const holder = globalThis as Holder;
  const frame = holder[FRAME]?.getStore();
  if (frame !== undefined) return frame[key];
  const server = holder[SERVER]?.layer ?? EMPTY_SERVER;
  let resolved = OUTSIDE_A_RUN.get(server);
  if (resolved === undefined) {
    resolved = resolveSettings({ registry: SETTINGS_REGISTRY, layers: { server } });
    OUTSIDE_A_RUN.set(server, resolved);
  }
  return resolved[key];
}
