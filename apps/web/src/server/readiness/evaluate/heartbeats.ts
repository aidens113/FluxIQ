import { isoAt } from "../monitoring";
import type { MonitoringAlert, MonitoringProbeResult } from "../monitoring";

export type HeartbeatFacts = {
  /** When the data-root owner last renewed its claim; null when there is no owner file to watch. */
  ownerRenewedAtMs: number | null;
  /** When each enrolled environment client last reported; null when no source lists them. */
  clientLastSeenAtMs: readonly number[] | null;
};

/** A missing data-root owner heartbeat, and enrolled environment clients that stopped reporting. */
export function evaluateHeartbeats(input: { facts: HeartbeatFacts; nowMs: number; ownerThresholdMs: number; clientThresholdMs: number }): MonitoringProbeResult {
  const { ownerRenewedAtMs, clientLastSeenAtMs } = input.facts;
  if (ownerRenewedAtMs === null && clientLastSeenAtMs === null) return { state: "not-configured" };
  const alerts: MonitoringAlert[] = [];
  if (ownerRenewedAtMs !== null && input.nowMs - ownerRenewedAtMs > input.ownerThresholdMs) {
    alerts.push({ kind: "heartbeat_missing", severity: "critical", since: isoAt(ownerRenewedAtMs), code: "owner_not_renewing" });
  }
  const silent = (clientLastSeenAtMs ?? []).filter((seen) => input.nowMs - seen > input.clientThresholdMs);
  if (silent.length > 0) {
    alerts.push({ kind: "heartbeat_missing", severity: "warning", since: isoAt(Math.min(...silent)), code: "clients_not_reporting", count: silent.length });
  }
  return alerts.length === 0 ? { state: "ok" } : { state: "alerts", alerts };
}
