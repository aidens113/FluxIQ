import { z } from "zod";
import { SETTING_LAYERS } from "../../../layers.ts";
import type { SettingDefinition } from "../../../definition.ts";
import { boundedIntSchema } from "../../schemas/index.ts";

/** `retryWaits.backoffMs`: the waits before each retry of a step; the last one repeats. */
export const retryWaitsBackoffMsSetting: SettingDefinition<number[]> = {
  key: "retryWaits.backoffMs",
  schema: z.array(boundedIntSchema(0, 30_000)).min(1).max(100),
  default: [250, 1_000, 2_000],
  description: "The waits before each retry of a step, in milliseconds; the last one repeats for any further retry.",
  kind: "behaviour",
  layers: SETTING_LAYERS,
  merge: "replace",
  carrier: "overrides"
};
