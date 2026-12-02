import { z } from "zod";
import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";

/** `timeoutMs`: the longest a run may take, at most 7 days. */
export const timeoutMsSetting: SettingDefinition<number> = {
  key: "timeoutMs",
  schema: z.number().int().positive().max(7 * 24 * 60 * 60 * 1000),
  default: undefined,
  derivedDefault: "None: a run has no clock and ends with its result, its budget or a Stop.",
  description: "The longest a run may take, in milliseconds, at most 7 days.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "options"
};
