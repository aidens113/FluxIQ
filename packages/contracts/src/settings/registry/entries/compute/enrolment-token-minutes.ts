import { z } from "zod";
import type { SettingDefinition } from "../../../definition.ts";

/** `compute.enrolmentTokenMinutes`: how long a new compute host enrolment token stays usable. */
export const computeEnrolmentTokenMinutesSetting: SettingDefinition<number> = {
  key: "compute.enrolmentTokenMinutes",
  schema: z.number().int().min(1).max(10_080),
  default: 60,
  description: "Minutes a new compute host enrolment token stays usable, unless whoever makes it says otherwise.",
  kind: "access",
  layers: ["default", "server"],
  merge: "replace",
  carrier: "none"
};
