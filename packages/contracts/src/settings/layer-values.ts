// What each layer above Core's default says, as the resolver reads it.

import type { SettingLayer, SettingScope } from "./definition.ts";

/**
 * Values keyed by setting key, flat: `{ "deadlines.llmCallMs": 30000 }`
 * (`flattenSettingsValues` turns the nested shape into this). A key whose value is
 * `undefined` or `null` says nothing.
 */
export type SettingsFlatValues = Readonly<Record<string, unknown>>;

/** One source's values and where they came from: a file's path, `flow:<id>`, `task:<id>`, `person:<id>`. */
export type SettingsSourceValues = {
  readonly values?: SettingsFlatValues | undefined;
  readonly from?: string | undefined;
};

/**
 * A layer's own values, plus its finer scopes (`SETTING_SCOPES`): a person's inside the
 * workspace layer, a Flow's and a task's inside the project layer. A scope is read only for a
 * key that lists it.
 */
export type SettingsLayerValues = SettingsSourceValues & {
  readonly scoped?: Partial<Record<SettingScope, SettingsSourceValues | undefined>> | undefined;
};

/** Every layer above Core's default, each what it says or nothing. */
export type SettingsLayers = Partial<Record<Exclude<SettingLayer, "default">, SettingsLayerValues | undefined>>;
