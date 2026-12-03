import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `retryWaits.perNodeMs`: the most the waits at one step may add up to. */
export const retryWaitsPerNodeMsSetting: SettingDefinition<number> = {
  key: "retryWaits.perNodeMs",
  schema: boundedIntSchema(0, 3_600_000),
  default: undefined,
  derivedDefault: "60 seconds, scaled up with retries above 3.",
  description: "The most all the waits between retries at one step may add up to, in milliseconds.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
