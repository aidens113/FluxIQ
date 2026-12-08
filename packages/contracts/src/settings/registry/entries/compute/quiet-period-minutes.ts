import { z } from "zod";
import type { SettingDefinition } from "../../../definition.ts";

/** `compute.defaultQuietPeriodMinutes`: how long a pool has more room than it needs before a host is drained. */
export const computeDefaultQuietPeriodMinutesSetting: SettingDefinition<number> = {
  key: "compute.defaultQuietPeriodMinutes",
  schema: z.number().int().min(1).max(10_080),
  default: 15,
  description: "Minutes a pool Core can shrink must have a whole host of spare room before its emptiest host is drained and then stopped, unless the pool sets its own. Running work is never interrupted.",
  kind: "access",
  layers: ["default", "server"],
  merge: "replace",
  carrier: "none"
};
