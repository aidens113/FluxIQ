/** What an operator's monitor can be told. Fixed words and counts only: never a path, id, key or message. */
export type MonitoringAlertKind =
  | "environment_transition_stuck"
  | "queue_age"
  | "heartbeat_missing"
  | "disk_low"
  | "backup_failed"
  | "backup_stale"
  | "orphaned_paid_resource";

export type MonitoringSeverity = "warning" | "critical";

export type MonitoringAlert = {
  kind: MonitoringAlertKind;
  severity: MonitoringSeverity;
  /** ISO time the condition began, as far as its source can tell. */
  since: string;
  /** A fixed word naming which condition within the kind. */
  code: string;
  /** How many things the alert covers, when the kind counts them. */
  count?: number;
};

/** One probe's answer: nothing wrong, alerts, or no source behind it on this deployment. */
export type MonitoringProbeResult = { state: "ok" } | { state: "alerts"; alerts: MonitoringAlert[] } | { state: "not-configured" };

export type MonitoringStatus = "ok" | "degraded" | "failing";

export type MonitoringReport = { status: MonitoringStatus; alerts: MonitoringAlert[] };
