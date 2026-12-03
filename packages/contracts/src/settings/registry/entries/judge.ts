import { z } from "zod";
import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";
import { FLUXNODE_JUDGE_MODES, type FluxNodeJudgeMode } from "../option-values/index.ts";

/** `judge`: when the judge runs; see `FLUXNODE_JUDGE_MODES`. */
export const judgeSetting: SettingDefinition<FluxNodeJudgeMode> = {
  key: "judge",
  schema: z.enum(FLUXNODE_JUDGE_MODES),
  default: "auto",
  description: "When a model checks the result: auto (only when there is no check of your own), always, or off.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "options"
};
