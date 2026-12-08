import type { ComputeResources } from "../model/index.ts";

/** The install's defaults a pool starts from (`compute.default*` settings). */
export type ComputePoolDefaults = {
  hostReserve: ComputeResources;
  /** Spare room, in environments. */
  headroom: number;
  quietPeriodMinutes: number;
};

/** The server profile, which decides the implicit pool and whether install pools may be shared. */
export type ComputeInstallProfile = "local" | "self-hosted" | "service";
