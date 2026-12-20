import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `predictionPolicy.minObservations`: minimum confirmed hits required before `speculate_exec`. */
export const predictionPolicyMinObservationsSetting: SettingDefinition<number> = {
  key: "predictionPolicy.minObservations",
  schema: boundedIntSchema(1, 1_000),
  default: 5,
  description: "Minimum confirmed hits for a transition before speculative execution is permitted.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
