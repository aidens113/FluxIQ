// What a service's host gives settings: the server layer (the self-host file's values, or a host's
// code option) and the panel's store. Bound per service by the host that builds it
// (`programs/_shared/runtime.ts`), keyed by the service object so the service class gains no
// member. A service nobody bound (in-process hosts, tests) has an empty server layer and a panel
// store in memory.

import type { SettingsSourceValues } from "@fluxiq/contracts/settings";
import { type SettingsBound, settingsBoundByOwner } from "./holder.ts";
import { SettingsPanelStore } from "./panel-store.ts";

export const SettingsBinding = Object.freeze({
  /** Binds `owner`'s server layer and panel store; a later bind replaces both. */
  bind(owner: object, input: { server?: SettingsSourceValues | undefined; panel: SettingsPanelStore }): void {
    settingsBoundByOwner.set(owner, { server: input.server ?? {}, panel: input.panel });
  },
  /** What `owner` was bound with, or an empty server layer and a memory panel store kept for it. */
  of(owner: object): SettingsBound {
    const bound = settingsBoundByOwner.get(owner);
    if (bound !== undefined) return bound;
    const unbound: SettingsBound = { server: {}, panel: new SettingsPanelStore() };
    settingsBoundByOwner.set(owner, unbound);
    return unbound;
  }
});
