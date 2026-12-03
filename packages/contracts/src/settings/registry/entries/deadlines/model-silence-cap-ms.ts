import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `deadlines.modelSilence.capMs`: the longest backoff after a silent model. */
export const deadlinesModelSilenceCapMsSetting: SettingDefinition<number> = {
  key: "deadlines.modelSilence.capMs",
  schema: boundedIntSchema(1_000, 600_000),
  default: 60_000,
  description: "The longest wait after a model goes silent, in milliseconds.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
