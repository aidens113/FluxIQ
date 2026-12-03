// The offline pair's view of what a host binds (`framework/settings/binding.ts`): the server's
// plain values and the panel store. Kept until E4 moves its callers.

import { SettingsBinding } from "../../../settings/index.ts";
import type { AutomationStudioOfflineSettingsPanelStore } from "./panel-store.ts";
import type { AutomationStudioOfflineSettingValues } from "./values.ts";

type Bound = { readonly server: AutomationStudioOfflineSettingValues; readonly panel: AutomationStudioOfflineSettingsPanelStore };

export const AutomationStudioOfflineSettingsBinding = Object.freeze({
  /** Binds `owner`'s server value and panel store; a later bind replaces both. */
  bind(owner: object, input: { server?: AutomationStudioOfflineSettingValues | undefined; panel: AutomationStudioOfflineSettingsPanelStore }): void {
    SettingsBinding.bind(owner, { server: { values: { ...input.server } }, panel: input.panel });
  },
  /** What `owner` was bound with, or an empty server value and a memory panel store kept for it. */
  of(owner: object): Bound {
    const bound = SettingsBinding.of(owner);
    return { server: (bound.server.values ?? {}) as AutomationStudioOfflineSettingValues, panel: bound.panel as AutomationStudioOfflineSettingsPanelStore };
  }
});
