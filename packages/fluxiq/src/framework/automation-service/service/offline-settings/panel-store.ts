// The offline pair's view of the panel's settings store (`framework/settings/panel-store.ts`):
// the same records, typed for the two booleans. Kept until E4 moves its callers.

import { SettingsPanelStore } from "../../../settings/index.ts";
import type { AutomationStudioOfflineSettingsChange } from "./change.ts";
import type { AutomationStudioOfflineSettingValues } from "./values.ts";

export class AutomationStudioOfflineSettingsPanelStore extends SettingsPanelStore {
  override async workspace(): Promise<AutomationStudioOfflineSettingValues> {
    return (await super.workspace()) as AutomationStudioOfflineSettingValues;
  }

  override async project(projectId: string): Promise<AutomationStudioOfflineSettingValues> {
    return (await super.project(projectId)) as AutomationStudioOfflineSettingValues;
  }

  override async setWorkspace(change: AutomationStudioOfflineSettingsChange): Promise<AutomationStudioOfflineSettingValues> {
    return (await super.setWorkspace(change)) as AutomationStudioOfflineSettingValues;
  }

  override async setProject(projectId: string, change: AutomationStudioOfflineSettingsChange): Promise<AutomationStudioOfflineSettingValues> {
    return (await super.setProject(projectId, change)) as AutomationStudioOfflineSettingValues;
  }
}
