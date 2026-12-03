import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `deadlines.modelSilence.baseMs`: the first backoff after a silent model. */
export const deadlinesModelSilenceBaseMsSetting: SettingDefinition<number> = {
  key: "deadlines.modelSilence.baseMs",
  schema: boundedIntSchema(1_000, 60_000),
  default: 5_000,
  description: "The first wait after a model goes silent, in milliseconds; later waits grow from it.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
