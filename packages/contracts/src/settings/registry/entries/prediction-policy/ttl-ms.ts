import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `predictionPolicy.ttlMs`: freshness expiry for stored transition entries, in milliseconds. */
export const predictionPolicyTtlMsSetting: SettingDefinition<number> = {
  key: "predictionPolicy.ttlMs",
  schema: boundedIntSchema(60_000, 7_776_000_000),
  default: 604_800_000,
  description: "Freshness expiry for stored transition entries before they are pruned, in milliseconds.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
