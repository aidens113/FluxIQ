// Settings after resolution: every value, the layer that set it, and where from.

import type { SettingLayer } from "./definition.ts";

/** The layer and source behind a value, or behind one entry of an `entries` setting. */
export type ResolvedSettingSource = {
  readonly setBy: SettingLayer;
  readonly from?: string;
};

/**
 * - `value`: the effective value; `undefined` when nothing set it and Core derives it;
 * - `setBy`, `from`: the layer that set it and its source; `default` when no layer did;
 * - `via`: the key whose value stood in because no layer set this one (`fallback`);
 * - `entries`: for an `entries` setting, the layer behind each surviving entry;
 * - `applied`: set by the engine, never by the resolver, when a rule it applies over the
 *   resolved value means the run used another (`why` says which rule).
 */
export type ResolvedSetting = ResolvedSettingSource & {
  readonly value: unknown;
  readonly via?: string;
  readonly entries?: Readonly<Record<string, ResolvedSettingSource>>;
  readonly applied?: { readonly value: unknown; readonly why: string };
};

/** Every resolved setting, by key. */
export type ResolvedSettings = Readonly<Record<string, ResolvedSetting>>;
