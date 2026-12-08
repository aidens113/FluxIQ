import type { GlobalProgramSettings } from "fluxiq";
import {
  PANEL_SETTINGS_REGISTRY,
  SERVER_SETTINGS_REGISTRY,
  SETTINGS_ACCESS_REGISTRY,
  SETTINGS_BEHAVIOUR_REGISTRY,
  type SettingDefinition
} from "fluxiq/settings";
import type { PanelResolvedSetting, PanelSettingItem, PanelSettingsResponse } from "./types";

/**
 * Builds the JSON response for `GET` and `PUT /api/panel/settings` from `fluxiq.programs.settings`.
 * Only includes the setting groups the caller is authorized to read (`includeBehaviour` and/or
 * `includeAccess`). Server-kind settings are read-only and included alongside access settings, as are the panel's own (`panel.*`), which the workspace may set.
 */
export async function buildPanelSettingsResponse(input: {
  settings: GlobalProgramSettings;
  projectId?: string | undefined;
  includeBehaviour: boolean;
  includeAccess: boolean;
}): Promise<PanelSettingsResponse> {
  const { settings, projectId, includeBehaviour, includeAccess } = input;
  const server = settings.server();
  const [workspaceRaw, projectRaw, resolvedRaw] = await Promise.all([
    settings.workspace(),
    projectId === undefined ? Promise.resolve(undefined) : settings.project(projectId),
    settings.resolvedFor(projectId)
  ]);
  const definitions: SettingDefinition<unknown>[] = [
    ...(includeBehaviour ? SETTINGS_BEHAVIOUR_REGISTRY : []),
    ...(includeAccess ? SETTINGS_ACCESS_REGISTRY : []),
    ...(includeAccess ? SERVER_SETTINGS_REGISTRY : []),
    ...(includeAccess ? PANEL_SETTINGS_REGISTRY : [])
  ];
  const visibleKeys = new Set(definitions.map((definition) => definition.key));
  const serverValues = server.values ?? {};
  const serverFrom = server.from;
  const items: PanelSettingItem[] = definitions.map((definition) => {
    const key = definition.key;
    const resolved = resolvedRaw[key];
    const hasServer = Object.prototype.hasOwnProperty.call(serverValues, key) && serverValues[key] !== undefined;
    const hasWorkspace = Object.prototype.hasOwnProperty.call(workspaceRaw, key) && workspaceRaw[key] !== undefined;
    const hasProject = projectRaw !== undefined && Object.prototype.hasOwnProperty.call(projectRaw, key) && projectRaw[key] !== undefined;
    return {
      key,
      kind: definition.kind,
      description: definition.description,
      value: definition.record !== undefined ? undefined : (resolved?.value ?? definition.default),
      setBy: resolved?.setBy ?? "default",
      ...(resolved?.from !== undefined ? { from: resolved.from } : {}),
      ...(resolved?.via !== undefined ? { via: resolved.via } : {}),
      ...(definition.default !== undefined ? { defaultValue: definition.default } : {}),
      ...(definition.derivedDefault !== undefined ? { derivedDefault: definition.derivedDefault } : {}),
      merge: definition.merge,
      layers: definition.layers,
      ...(hasServer ? { serverValue: serverValues[key], ...(serverFrom !== undefined ? { serverFrom } : {}) } : {}),
      ...(hasWorkspace ? { workspaceValue: workspaceRaw[key] } : {}),
      ...(hasProject ? { projectValue: projectRaw[key] } : {}),
      ...(definition.record !== undefined ? { record: definition.record } : {})
    };
  });
  const resolved: Record<string, PanelResolvedSetting> = {};
  for (const item of items) {
    if (item.record !== undefined) continue;
    resolved[item.key] = {
      kind: item.kind,
      value: item.value,
      setBy: item.setBy,
      ...(item.from !== undefined ? { from: item.from } : {}),
      ...(item.via !== undefined ? { via: item.via } : {})
    };
  }
  const workspace = filterKeys(workspaceRaw, visibleKeys);
  const project = projectRaw === undefined ? undefined : filterKeys(projectRaw, visibleKeys);
  return {
    ...(projectId !== undefined ? { projectId } : {}),
    ...(serverFrom !== undefined ? { serverFile: serverFrom } : {}),
    canReadAccess: includeAccess,
    items,
    workspace,
    ...(project !== undefined ? { project } : {}),
    resolved
  };
}

function filterKeys(values: Readonly<Record<string, unknown>>, visible: ReadonlySet<string>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([key, value]) => visible.has(key) && value !== undefined));
}
