import { z } from "zod";
import type { SettingDefinition } from "../../../definition.ts";

/** `compute.pools`: a pointer. The pools environments run on are records in the compute store and the server's file. */
export const computePoolsSetting: SettingDefinition<never> = {
  key: "compute.pools",
  schema: z.never(),
  default: undefined,
  derivedDefault: "One pool of the install's own enrolled compute hosts until an operator adds more.",
  description: "The pools of compute hosts environments run on. Managed in the panel's Settings, under Compute, or in the server's file (server.compute.pools).",
  kind: "access",
  layers: ["default", "server"],
  merge: "replace",
  carrier: "none",
  record: "compute pools (Settings, Compute)"
};
