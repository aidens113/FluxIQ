import { isoAt } from "../monitoring";
import type { MonitoringProbeResult } from "../monitoring";

/** Free space of the volume holding the FluxIQ root. */
export function evaluateDisk(input: { space: { freeBytes: number; totalBytes: number } | null; nowMs: number; warnFreePercent: number; criticalFreePercent: number }): MonitoringProbeResult {
  if (input.space === null || input.space.totalBytes <= 0) return { state: "not-configured" };
  const freePercent = (input.space.freeBytes / input.space.totalBytes) * 100;
  if (freePercent < input.criticalFreePercent) return { state: "alerts", alerts: [{ kind: "disk_low", severity: "critical", since: isoAt(input.nowMs), code: "free_space_critical" }] };
  if (freePercent < input.warnFreePercent) return { state: "alerts", alerts: [{ kind: "disk_low", severity: "warning", since: isoAt(input.nowMs), code: "free_space_low" }] };
  return { state: "ok" };
}
