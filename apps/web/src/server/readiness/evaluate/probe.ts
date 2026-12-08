import type { MonitoringAlertKind, MonitoringProbeResult } from "../monitoring";

/** Runs one probe; a probe that throws is itself an alert on its kind, with no message carried. */
export async function runMonitoringProbe(kind: MonitoringAlertKind, nowMs: number, run: () => Promise<MonitoringProbeResult> | MonitoringProbeResult): Promise<MonitoringProbeResult> {
  try {
    return await run();
  } catch {
    return { state: "alerts", alerts: [{ kind, severity: "warning", since: new Date(nowMs).toISOString(), code: "probe_failed" }] };
  }
}
