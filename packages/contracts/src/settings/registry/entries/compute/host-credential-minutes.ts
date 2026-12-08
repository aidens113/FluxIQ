import { z } from "zod";
import type { SettingDefinition } from "../../../definition.ts";

/** `compute.hostCredentialMinutes`: how long one compute host credential lasts before the host renews it. */
export const computeHostCredentialMinutesSetting: SettingDefinition<number> = {
  key: "compute.hostCredentialMinutes",
  schema: z.number().int().min(1).max(1_440),
  default: 15,
  description: "Minutes one compute host credential lasts. A connected host renews it well before then.",
  kind: "access",
  layers: ["default", "server"],
  merge: "replace",
  carrier: "none"
};
