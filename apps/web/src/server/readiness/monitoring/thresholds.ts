export type MonitoringThresholds = {
  transitionStuckMs: number;
  queueAgeMs: number;
  ownerHeartbeatMs: number;
  clientHeartbeatMs: number;
  diskWarnFreePercent: number;
  diskCriticalFreePercent: number;
  backupStaleMs: number;
};

const MINUTE = 60_000;

export const DEFAULT_MONITORING_THRESHOLDS: MonitoringThresholds = Object.freeze({
  transitionStuckMs: 10 * MINUTE,
  queueAgeMs: 15 * MINUTE,
  ownerHeartbeatMs: MINUTE,
  clientHeartbeatMs: 2 * MINUTE,
  diskWarnFreePercent: 15,
  diskCriticalFreePercent: 5,
  backupStaleMs: 26 * 60 * MINUTE
});

const NAMES: Record<keyof MonitoringThresholds, string> = {
  transitionStuckMs: "FLUXIQ_MONITORING_TRANSITION_STUCK_MS",
  queueAgeMs: "FLUXIQ_MONITORING_QUEUE_AGE_MS",
  ownerHeartbeatMs: "FLUXIQ_MONITORING_OWNER_HEARTBEAT_MS",
  clientHeartbeatMs: "FLUXIQ_MONITORING_CLIENT_HEARTBEAT_MS",
  diskWarnFreePercent: "FLUXIQ_MONITORING_DISK_WARN_FREE_PERCENT",
  diskCriticalFreePercent: "FLUXIQ_MONITORING_DISK_CRITICAL_FREE_PERCENT",
  backupStaleMs: "FLUXIQ_MONITORING_BACKUP_STALE_MS"
};

/** Thresholds decide when to alert and never limit work. An unset or non-positive value keeps the default. */
export function resolveMonitoringThresholds(env: Record<string, string | undefined>): MonitoringThresholds {
  const resolved = { ...DEFAULT_MONITORING_THRESHOLDS };
  for (const key of Object.keys(NAMES) as (keyof MonitoringThresholds)[]) {
    const value = Number(env[NAMES[key]]);
    if (Number.isFinite(value) && value > 0) resolved[key] = value;
  }
  return resolved;
}
