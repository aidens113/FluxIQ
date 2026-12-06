import type { SettingKind, SettingLayer, SettingMerge } from "fluxiq/settings";

/** One setting as the panel's `/api/panel/settings` route describes it. */
export type PanelSettingItem = {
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

/** One resolved entry in the `resolved` map of `/api/panel/settings`. */
export type PanelResolvedSetting = {
  readonly kind: SettingKind;
  readonly value: unknown;
  readonly setBy: SettingLayer;
  readonly from?: string | undefined;
  readonly via?: string | undefined;
};

/** Response payload of `GET` and `PUT /api/panel/settings`. */
export type PanelSettingsResponse = {
  readonly projectId?: string | undefined;
  readonly serverFile?: string | undefined;
  readonly canReadAccess: boolean;
  readonly items: readonly PanelSettingItem[];
  readonly workspace: Readonly<Record<string, unknown>>;
  readonly project?: Readonly<Record<string, unknown>> | undefined;
  readonly resolved: Readonly<Record<string, PanelResolvedSetting>>;
};

/** One validation issue reported by `PUT /api/panel/settings`. */
export type PanelSettingsProblem = {
  readonly key: string;
  readonly problem: string;
};

/** Validated change parsed from a `PUT /api/panel/settings` request body. */
export type PanelSettingsChange = {
  readonly scope: { readonly kind: "workspace" } | { readonly kind: "project"; readonly projectId: string };
  readonly values: Readonly<Record<string, unknown>>;
  readonly hasBehaviour: boolean;
  readonly hasAccess: boolean;
};
