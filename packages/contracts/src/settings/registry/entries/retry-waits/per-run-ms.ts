import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `retryWaits.perRunMs`: the most the waits in one run may add up to. */
export const retryWaitsPerRunMsSetting: SettingDefinition<number> = {
  key: "retryWaits.perRunMs",
  schema: boundedIntSchema(0, 86_400_000),
  default: undefined,
  derivedDefault: "5 minutes, scaled up with retries above 3.",
  description: "The most all the waits between retries in one run may add up to, in milliseconds.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
