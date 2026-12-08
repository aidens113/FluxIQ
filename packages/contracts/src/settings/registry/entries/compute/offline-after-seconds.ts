import { z } from "zod";
import type { SettingDefinition } from "../../../definition.ts";

/** `compute.offlineAfterSeconds`: how long a compute host may be disconnected before it counts as offline. */
export const computeOfflineAfterSecondsSetting: SettingDefinition<number> = {
  key: "compute.offlineAfterSeconds",
  schema: z.number().int().min(1).max(86_400),
  default: 30,
  description: "Seconds a compute host may be disconnected (a network blip) before it counts as offline. Its running environments are never started a second time elsewhere.",
  kind: "access",
  layers: ["default", "server"],
  merge: "replace",
  carrier: "none"
};
