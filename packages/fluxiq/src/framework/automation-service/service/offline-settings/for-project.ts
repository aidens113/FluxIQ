import type { AutomationStudioOfflineSettingsResolved } from "../flow-recordings/index.ts";
import { resolveSettingsForRun } from "../../../settings/index.ts";
import { offlinePairOf } from "./pair.ts";

/**
 * The two settings for an attempt in `projectId` of `owner` (a service): its server value, the
 * panel's workspace and project values, and whatever the calling context's caller brought.
 */
export async function automationStudioOfflineSettingsFor(owner: object, projectId: string): Promise<AutomationStudioOfflineSettingsResolved> {
  return offlinePairOf(await resolveSettingsForRun(owner, { projectId }));
}
