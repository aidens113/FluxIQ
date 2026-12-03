// The finer panel scopes, least to most specific, and the layer each sits inside.

import type { SettingLayer, SettingScope } from "./definition.ts";

/**
 * A person's value is read inside the workspace layer, above the workspace's own; a Flow's
 * and then a task's inside the project layer, above the project's own. A scope is read only
 * for a key that lists it in `scopes`.
 */
export const SETTING_SCOPES: readonly { readonly scope: SettingScope; readonly layer: SettingLayer }[] = Object.freeze([
  Object.freeze({ scope: "person" as const, layer: "workspace" as const }),
  Object.freeze({ scope: "flow" as const, layer: "project" as const }),
  Object.freeze({ scope: "task" as const, layer: "project" as const })
]);
