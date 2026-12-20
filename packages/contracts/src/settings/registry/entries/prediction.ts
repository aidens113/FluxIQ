import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";
import { fluxNodePredictionModeSchema, type FluxNodePredictionMode } from "../option-values/index.ts";

/** `prediction`: how next-action prediction runs; see `FLUXNODE_PREDICTION_MODES`. */
export const predictionSetting: SettingDefinition<FluxNodePredictionMode> = {
  key: "prediction",
  schema: fluxNodePredictionModeSchema,
  default: "off",
  description: "Next-action prediction mode: off disables it, shadow learns silently, speculate_prep emits prepare hints, and speculate_exec also runs eligible actions.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "options"
};
