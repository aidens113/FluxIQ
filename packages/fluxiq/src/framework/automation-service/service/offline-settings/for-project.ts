import type { AutomationStudioOfflineSettingsResolved } from "../flow-recordings/index.ts";
import { AutomationStudioOfflineSettingsBinding } from "./binding.ts";
import { AutomationStudioOfflineSettingsCallerLayers } from "./caller-layers.ts";
import { resolveAutomationStudioOfflineSettings } from "./resolve.ts";

/**
 * The two settings for an attempt in `projectId` of `owner` (a service): its server value, the
 * panel's workspace and project values, and whatever the calling context's caller brought.
 */
export async function automationStudioOfflineSettingsFor(owner: object, projectId: string): Promise<AutomationStudioOfflineSettingsResolved> {
  const { server, panel } = AutomationStudioOfflineSettingsBinding.of(owner);
  const [workspace, project] = await Promise.all([panel.workspace(), panel.project(projectId)]);
  return resolveAutomationStudioOfflineSettings({ server, workspace, project, ...AutomationStudioOfflineSettingsCallerLayers.current() });
}
