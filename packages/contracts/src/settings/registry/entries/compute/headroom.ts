import { z } from "zod";
import type { SettingDefinition } from "../../../definition.ts";

/** `compute.defaultHeadroom`: spare room a growable pool keeps free, in environments. */
export const computeDefaultHeadroomSetting: SettingDefinition<number> = {
  key: "compute.defaultHeadroom",
  schema: z.number().int().min(0).max(1_000),
  default: 1,
  description: "Spare room, in environments, a pool Core can grow keeps free so the next start does not wait for a machine, unless the pool sets its own.",
  kind: "access",
  layers: ["default", "server"],
  merge: "replace",
  carrier: "none"
};
