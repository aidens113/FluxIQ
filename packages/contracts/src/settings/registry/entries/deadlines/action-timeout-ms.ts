import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `deadlines.actionTimeoutMs`: the longest a single environment action call may wait for a response, in milliseconds. */
export const deadlinesActionTimeoutMsSetting: SettingDefinition<number> = {
  key: "deadlines.actionTimeoutMs",
  schema: boundedIntSchema(5_000, 300_000),
  default: 30_000,
  description: "How long a single environment action call may wait for a response before timing out, in milliseconds.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
