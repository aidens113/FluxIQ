// Where the panel keeps the two offline settings (t1114, I-7): one value pair for the workspace
// and one per project, set by a person in the panel (user, 2026-11-27: configuration lives in the
// panel). Kept as records in a workspace repository beside the panel's other workspace records
// (`programs/_shared/runtime.ts` opens it); with none, in memory for the life of the process, as an
// in-process host keeps everything else. A setting left unset is decided by the layers below it.

import type { JsonObject } from "../../../../core/index.ts";
import { createRecord } from "../../../persistence/repository/sqlite-repository.ts";
import type { Repository } from "../../../persistence/repository/types.ts";
import type { AutomationStudioOfflineSettingsChange } from "./change.ts";
import type { AutomationStudioOfflineSettingValues } from "./values.ts";

const WORKSPACE_ID = "offline-settings:workspace";
const SETTINGS: readonly (keyof AutomationStudioOfflineSettingValues)[] = Object.freeze(["recordings", "offlineEngine"]);

export class AutomationStudioOfflineSettingsPanelStore {
  /** The repository record kind these settings are kept under. */
  static readonly kind = "automation.offline-settings";
  private readonly repository: Repository | undefined;
  private readonly memory = new Map<string, AutomationStudioOfflineSettingValues>();
  private readonly now: () => number;

  constructor(options: { repository?: Repository | undefined; now?: () => number } = {}) {
    this.repository = options.repository;
    this.now = options.now ?? Date.now;
  }

  /** What the panel set for the whole workspace. */
  async workspace(): Promise<AutomationStudioOfflineSettingValues> {
    return await this.read(WORKSPACE_ID);
  }

  /** What the panel set for one project. */
  async project(projectId: string): Promise<AutomationStudioOfflineSettingValues> {
    return await this.read(projectRecordId(projectId));
  }

  async setWorkspace(change: AutomationStudioOfflineSettingsChange): Promise<AutomationStudioOfflineSettingValues> {
    return await this.write(WORKSPACE_ID, change);
  }

  async setProject(projectId: string, change: AutomationStudioOfflineSettingsChange): Promise<AutomationStudioOfflineSettingValues> {
    return await this.write(projectRecordId(projectId), change);
  }

  private async read(id: string): Promise<AutomationStudioOfflineSettingValues> {
    if (this.repository === undefined) return this.memory.get(id) ?? {};
    const record = await this.repository.get(id);
    return record === null ? {} : valuesOf(record.data);
  }

  private async write(id: string, change: AutomationStudioOfflineSettingsChange): Promise<AutomationStudioOfflineSettingValues> {
    const before = await this.read(id);
    const next: { recordings?: boolean; offlineEngine?: boolean } = {};
    for (const setting of SETTINGS) {
      const kept = before[setting];
      if (typeof kept === "boolean") next[setting] = kept;
    }
    for (const setting of SETTINGS) {
      if (!(setting in change)) continue;
      const value = change[setting];
      if (value === null) delete next[setting];
      else if (typeof value === "boolean") next[setting] = value;
      else throw new Error(`The ${setting} setting is on (true), off (false), or left to the layers below (null).`);
    }
    if (this.repository === undefined) this.memory.set(id, next);
    else await this.repository.put(createRecord({ id, kind: AutomationStudioOfflineSettingsPanelStore.kind, data: next as JsonObject, nowMs: this.now() }));
    return next;
  }
}

function projectRecordId(projectId: string): string {
  if (typeof projectId !== "string" || !projectId.trim()) throw new Error("A project's offline settings need its id.");
  return `offline-settings:project:${projectId}`;
}

/** Only the two booleans a stored record holds; anything else stored there is not a setting. */
function valuesOf(data: JsonObject): AutomationStudioOfflineSettingValues {
  return {
    ...(typeof data.recordings === "boolean" ? { recordings: data.recordings } : {}),
    ...(typeof data.offlineEngine === "boolean" ? { offlineEngine: data.offlineEngine } : {})
  };
}
