import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";
import { fluxNodeReasonerModeSchema, type FluxNodeReasonerMode } from "../option-values/index.ts";

/** `reasoner`: which reasoning engine drives a run; see `FLUXNODE_REASONER_MODES`. */
export const reasonerSetting: SettingDefinition<FluxNodeReasonerMode> = {
  key: "reasoner",
  schema: fluxNodeReasonerModeSchema,
  default: "llm",
  description: "Reasoning engine mode: llm uses the language-model loop, and symbolic uses the deterministic symbolic connections engine.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "options"
};
