import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";
import { boundedIntSchema } from "../schemas/index.ts";

/** `pace.minStepGapMs`: the least gap between steps. */
export const paceMinStepGapMsSetting: SettingDefinition<number> = {
  key: "pace.minStepGapMs",
  schema: boundedIntSchema(0, 600_000),
  default: undefined,
  derivedDefault: "None: steps follow each other with only the pauses humanness adds.",
  description: "The shortest wait between two steps, in milliseconds.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
