import { z } from "zod";
import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";

/** `recordings`: whether each exploring or repairing attempt's recording is kept with its Flow. */
export const recordingsSetting: SettingDefinition<boolean> = {
  key: "recordings",
  schema: z.boolean(),
  default: true,
  description: "Keep a recording of every run that explores or repairs, so the Flow can be checked against it later.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "options"
};
