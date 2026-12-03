import { z } from "zod";
import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";

/** `offlineEngine`: whether the offline engine checks a drafted Flow against its recordings. */
export const offlineEngineSetting: SettingDefinition<boolean> = {
  key: "offlineEngine",
  schema: z.boolean(),
  default: true,
  description: "Run a drafted Flow offline against its saved recordings before trusting it.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "options"
};
