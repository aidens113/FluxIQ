// What a service's host gives the offline settings: the server's own value (the layer it was
// started with) and the panel's store. Bound per service by the host that builds it
// (`programs/_shared/runtime.ts`), keyed by the service object as its humanness reader is, so the
// service class gains no member. A service nobody bound (in-process hosts, tests) has no server
// value and a panel store in memory.

import { AutomationStudioOfflineSettingsPanelStore } from "./panel-store.ts";
import type { AutomationStudioOfflineSettingValues } from "./values.ts";

type Bound = { readonly server: AutomationStudioOfflineSettingValues; readonly panel: AutomationStudioOfflineSettingsPanelStore };

const BOUND = new WeakMap<object, Bound>();

export const AutomationStudioOfflineSettingsBinding = Object.freeze({
  /** Binds `owner`'s server value and panel store; a later bind replaces both. */
  bind(owner: object, input: { server?: AutomationStudioOfflineSettingValues | undefined; panel: AutomationStudioOfflineSettingsPanelStore }): void {
    BOUND.set(owner, { server: input.server ?? {}, panel: input.panel });
  },
  /** What `owner` was bound with, or an empty server value and a memory panel store kept for it. */
  of(owner: object): Bound {
    const bound = BOUND.get(owner);
    if (bound !== undefined) return bound;
    const unbound: Bound = { server: {}, panel: new AutomationStudioOfflineSettingsPanelStore() };
    BOUND.set(owner, unbound);
    return unbound;
  }
});
