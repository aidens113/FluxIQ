import type { BackupStatusRead } from "../backup";
import { isoAt } from "../monitoring";
import type { MonitoringAlert, MonitoringProbeResult } from "../monitoring";

const SAFE_CODE = /^[a-z0-9_.-]{1,48}$/u;

/** A failed latest backup and a backup with no success inside the threshold. Only the worker's short code is passed on. */
export function evaluateBackup(input: { read: BackupStatusRead; nowMs: number; staleAfterMs: number }): MonitoringProbeResult {
  const { read } = input;
  // No status file means no backup worker is writing one on this deployment.
  if (read.kind === "missing") return { state: "not-configured" };
  if (read.kind === "unreadable") return { state: "alerts", alerts: [{ kind: "backup_failed", severity: "warning", since: isoAt(input.nowMs), code: "status_unreadable" }] };
  const { lastSuccessAt, lastFailure } = read.status;
  const alerts: MonitoringAlert[] = [];
  if (lastFailure !== null && (lastSuccessAt === null || Date.parse(lastFailure.at) > Date.parse(lastSuccessAt))) {
    alerts.push({ kind: "backup_failed", severity: "critical", since: lastFailure.at, code: SAFE_CODE.test(lastFailure.code) ? lastFailure.code : "unknown" });
  }
  if (lastSuccessAt === null) {
    alerts.push({ kind: "backup_stale", severity: "critical", since: read.status.lastAttemptAt, code: "never_succeeded" });
  } else if (input.nowMs - Date.parse(lastSuccessAt) > input.staleAfterMs) {
    alerts.push({ kind: "backup_stale", severity: "warning", since: lastSuccessAt, code: "no_recent_success" });
  }
  return alerts.length === 0 ? { state: "ok" } : { state: "alerts", alerts };
}
