import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `predictionPolicy.maxEntries`: maximum stored transition entries per project and task. */
export const predictionPolicyMaxEntriesSetting: SettingDefinition<number> = {
  key: "predictionPolicy.maxEntries",
  schema: boundedIntSchema(16, 10_000),
  default: 1_000,
  description: "Maximum stored next-action transition entries kept per project and task.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
