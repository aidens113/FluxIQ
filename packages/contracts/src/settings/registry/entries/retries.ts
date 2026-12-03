import { z } from "zod";
import { SETTING_LAYERS } from "../../layers.ts";
import type { SettingDefinition } from "../../definition.ts";
import { FLUXNODE_MIN_RETRIES } from "../option-values/index.ts";

/** `retries`: retries per step, at least 3, at most 100. */
export const retriesSetting: SettingDefinition<number> = {
  key: "retries",
  schema: z.number().int().min(FLUXNODE_MIN_RETRIES, `retries is at least ${FLUXNODE_MIN_RETRIES}: the first attempt plus 3 is the floor on every step.`).max(100),
  default: FLUXNODE_MIN_RETRIES,
  description: "How many times a step is tried again after it fails, on top of the first try. At least 3.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "options"
};
