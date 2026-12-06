import type { SettingKind, SettingLayer, SettingMerge } from "fluxiq/settings";

/** One setting returned by `/api/panel/settings`. */
export type EngineSettingItem = {
  readonly key: string;
  readonly kind: SettingKind;
  readonly description: string;
  readonly value: unknown;
  readonly setBy: SettingLayer;
  readonly from?: string | undefined;
  readonly via?: string | undefined;
  readonly defaultValue?: unknown;
  readonly derivedDefault?: string | undefined;
  readonly merge: SettingMerge;
  readonly layers: readonly SettingLayer[];
  readonly serverValue?: unknown;
  readonly serverFrom?: string | undefined;
  readonly workspaceValue?: unknown;
  readonly projectValue?: unknown;
  readonly record?: string | undefined;
};

/** Snapshot read from `GET` or `PUT /api/panel/settings`. */
export type EngineSettingsRead = {
  readonly projectId?: string | undefined;
  readonly serverFile?: string | undefined;
  readonly canReadAccess: boolean;
  readonly items: readonly EngineSettingItem[];
  readonly workspace: Readonly<Record<string, unknown>>;
  readonly project?: Readonly<Record<string, unknown>> | undefined;
};

/** Target layer for a `PUT /api/panel/settings` update. */
export type EngineSettingsScope = { readonly scope: "workspace" } | { readonly scope: "project"; readonly projectId: string };

/** Client port over `/api/panel/settings`. */
export type EngineSettingsApi = {
  read(projectId?: string): Promise<{ ok: true; settings: EngineSettingsRead } | { ok: false; error: string }>;
  write(scope: EngineSettingsScope, values: Readonly<Record<string, unknown>>): Promise<{ ok: true; settings: EngineSettingsRead } | { ok: false; error: string }>;
};
