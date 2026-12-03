// Where the panel keeps settings (settings plan, E2): one set of values for the workspace, one per
// project, and one per person, Flow or task for the keys that read those scopes (user, 2026-11-27:
// configuration lives in the panel). Kept as records in a workspace repository beside the panel's
// other workspace records (`programs/_shared/runtime.ts` opens it); with none, in memory for the
// life of the process. A key left unset is decided by the layers below it. Values are checked as
// they enter, by the registry (`checkSettingsAtLayer`), and old `automation.offline-settings`
// records are not read (MVP scope).

import { SETTINGS_REGISTRY, checkSettingsAtLayer, nestSettingsValues } from "@fluxiq/contracts/settings";
import type { SettingScope, SettingsFlatValues, SettingsRegistry } from "@fluxiq/contracts/settings";
import type { JsonObject } from "../../core/index.ts";
import { createRecord } from "../persistence/repository/sqlite-repository.ts";
import type { Repository } from "../persistence/repository/types.ts";
import type { SettingsChange } from "./change.ts";

const WORKSPACE_ID = "settings:workspace";

export class SettingsPanelStore {
  /** The repository record kind these settings are kept under. */
  static readonly kind = "automation.settings";
  private readonly repository: Repository | undefined;
  private readonly registry: SettingsRegistry;
  private readonly memory = new Map<string, SettingsFlatValues>();
  private readonly now: () => number;

  constructor(options: { repository?: Repository | undefined; registry?: SettingsRegistry; now?: () => number } = {}) {
    this.repository = options.repository;
    this.registry = options.registry ?? SETTINGS_REGISTRY;
    this.now = options.now ?? Date.now;
  }

  /** What the panel set for the whole workspace. */
  async workspace(): Promise<SettingsFlatValues> {
    return await this.read(WORKSPACE_ID);
  }

  /** What the panel set for one project. */
  async project(projectId: string): Promise<SettingsFlatValues> {
    return await this.read(recordId("project", projectId));
  }

  /** What the panel set for one person, one Flow or one task (a key reads only the scopes it lists). */
  async scoped(scope: SettingScope, id: string): Promise<SettingsFlatValues> {
    return await this.read(recordId(scope, id));
  }

  async setWorkspace(change: SettingsChange): Promise<SettingsFlatValues> {
    return await this.write(WORKSPACE_ID, "workspace", undefined, change);
  }

  async setProject(projectId: string, change: SettingsChange): Promise<SettingsFlatValues> {
    return await this.write(recordId("project", projectId), "project", undefined, change);
  }

  async setScoped(scope: SettingScope, id: string, change: SettingsChange): Promise<SettingsFlatValues> {
    return await this.write(recordId(scope, id), scope === "person" ? "workspace" : "project", scope, change);
  }

  private async read(id: string): Promise<SettingsFlatValues> {
    if (this.repository === undefined) return this.memory.get(id) ?? {};
    const record = await this.repository.get(id);
    return record === null ? {} : this.valuesOf(record.data);
  }

  private async write(id: string, layer: "workspace" | "project", scope: SettingScope | undefined, change: SettingsChange): Promise<SettingsFlatValues> {
    const known = new Set(this.registry.filter((definition) => definition.record === undefined).map((definition) => definition.key));
    const next: Record<string, unknown> = { ...(await this.read(id)) };
    const set: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(change)) {
      if (value === undefined) continue;
      if (value !== null) set[key] = value;
      else if (known.has(key)) delete next[key];
      else throw new Error(`${key}: is not a setting.`);
    }
    // The registry checks what is set, in the nested shape every layer writes; a refused key refuses the whole change.
    const checked = checkSettingsAtLayer({ registry: this.registry, layer, scope, values: nestSettingsValues(set) });
    if (checked.issues.length > 0) throw new Error(checked.issues.map((issue) => `${issue.path.join(".") || "settings"}: ${issue.message}`).join(" "));
    Object.assign(next, checked.values);
    if (this.repository === undefined) this.memory.set(id, next);
    else await this.repository.put(createRecord({ id, kind: SettingsPanelStore.kind, data: next as JsonObject, nowMs: this.now() }));
    return next;
  }

  /** Only the registered value settings a stored record holds; anything else stored there is not a setting. */
  private valuesOf(data: JsonObject): SettingsFlatValues {
    const known = new Set(this.registry.filter((definition) => definition.record === undefined).map((definition) => definition.key));
    return Object.fromEntries(Object.entries(data).filter(([key]) => known.has(key)));
  }
}

function recordId(kind: "project" | SettingScope, id: string): string {
  if (typeof id !== "string" || !id.trim()) throw new Error(`A ${kind}'s settings need its id.`);
  return `settings:${kind}:${id}`;
}
