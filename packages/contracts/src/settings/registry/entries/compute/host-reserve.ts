import { z } from "zod";
import type { SettingDefinition } from "../../../definition.ts";

/** The values of `compute.defaultHostReserve`. */
type HostReserve = { memoryBytes: number; cpus: number };

/** `compute.defaultHostReserve`: what each compute host keeps back for its own system, unless its pool says otherwise. */
export const computeDefaultHostReserveSetting: SettingDefinition<HostReserve> = {
  key: "compute.defaultHostReserve",
  schema: z.object({ memoryBytes: z.number().int().min(0), cpus: z.number().min(0) }).strict(),
  default: { memoryBytes: 1024 ** 3, cpus: 0.5 },
  description: "Memory (bytes) and CPUs each compute host keeps back for its own system, unless its pool sets its own.",
  kind: "access",
  layers: ["default", "server"],
  merge: "replace",
  carrier: "none"
};
