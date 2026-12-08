import { computeFrameFields as f } from "./frame-fields.ts";
import type { ComputeHostEnvironmentReport } from "./types.ts";

const OBSERVATIONS = ["absent", "partial", "stopped", "running", "crashed"] as const;

/** Reads one environment a host reports: its id, the epoch its container carries and what Docker shows. */
export function parseComputeEnvironmentReport(value: unknown, where: string): ComputeHostEnvironmentReport {
  const bag = f.record(value, ["environmentId", "epoch", "observation"], where);
  return { environmentId: f.environmentId(bag, "environmentId", where), epoch: f.count(bag, "epoch", where), observation: f.oneOf(bag, "observation", where, OBSERVATIONS) };
}
