import { isoAt } from "../monitoring";
import type { MonitoringProbeResult } from "../monitoring";

/** Paid resources a provider holds that no environment record owns: the count from the driver's `findOrphans`, or null with no driver. */
export function evaluateOrphans(input: { orphanCount: number | null; nowMs: number }): MonitoringProbeResult {
  if (input.orphanCount === null) return { state: "not-configured" };
  if (input.orphanCount <= 0) return { state: "ok" };
  return { state: "alerts", alerts: [{ kind: "orphaned_paid_resource", severity: "critical", since: isoAt(input.nowMs), code: "unowned_resources_found", count: input.orphanCount }] };
}
