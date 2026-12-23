import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `repeatPolicy.singleCycleAt`: repetitions of a short cycle before flagging a loop. */
export const repeatPolicySingleCycleAtSetting: SettingDefinition<number> = {
  key: "repeatPolicy.singleCycleAt",
  schema: boundedIntSchema(0, 50),
  default: 3,
  description: "Repetitions of a single-step or short alternating cycle before flagging a loop (0 disables this guard).",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
