// The one holder of what a host binds, per process, however many copies of Core it loads (the
// t738 pattern, `runtime/run-overrides/store.ts`): the web panel bundles Core while the domain
// imports Core's `dist`, so a module-local WeakMap would be two and a binding made in one copy
// invisible to the other. The registered symbol holds only the WeakMap. Internal to this directory.

import type { SettingsSourceValues } from "@fluxiq/contracts/settings";
import type { SettingsPanelStore } from "./panel-store.ts";

/** What a service was bound with: the server layer and the panel's store. */
export type SettingsBound = { readonly server: SettingsSourceValues; readonly panel: SettingsPanelStore };

const HOLDER = Symbol.for("fluxiq.settings.binding");

const holder = globalThis as typeof globalThis & { [HOLDER]?: WeakMap<object, SettingsBound> };

export const settingsBoundByOwner: WeakMap<object, SettingsBound> = holder[HOLDER] ??= new WeakMap<object, SettingsBound>();
