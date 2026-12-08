import type { BackupStatusRead } from "../backup";
import { evaluateBackup } from "./backup";
import { evaluateDisk } from "./disk";
import { evaluateEnvironmentTransitions, type EnvironmentTransitionFact } from "./environment-transitions";
import { evaluateHeartbeats, type HeartbeatFacts } from "./heartbeats";
import { evaluateOrphans } from "./orphans";
import { evaluateQueueAge } from "./queue-age";
import type { MonitoringThresholds } from "../monitoring";
import type { MonitoringAlert, MonitoringReport } from "../monitoring";
import { runMonitoringProbe } from "./probe";

/** Each source is injected; one that is absent on this deployment answers null (or undefined for the queue) and reads as not-configured. */
export type MonitoringProbes = {
  environmentTransitions: () => Promise<readonly EnvironmentTransitionFact[] | null>;
  oldestWaitingSinceMs: () => Promise<number | null | undefined>;
  heartbeats: () => Promise<HeartbeatFacts>;
  diskSpace: () => Promise<{ freeBytes: number; totalBytes: number } | null>;
  backupStatus: () => Promise<BackupStatusRead>;
  findOrphans: () => Promise<number | null>;
};

/** Runs every probe and folds the alerts into one status: failing with any critical alert, degraded with any other, else ok. */
export async function evaluateMonitoring(input: { probes: MonitoringProbes; thresholds: MonitoringThresholds; nowMs: number }): Promise<MonitoringReport> {
  const { probes, thresholds, nowMs } = input;
  const results = await Promise.all([
    runMonitoringProbe("environment_transition_stuck", nowMs, async () => evaluateEnvironmentTransitions({ facts: await probes.environmentTransitions(), nowMs, thresholdMs: thresholds.transitionStuckMs })),
    runMonitoringProbe("queue_age", nowMs, async () => evaluateQueueAge({ oldestWaitingSinceMs: await probes.oldestWaitingSinceMs(), nowMs, thresholdMs: thresholds.queueAgeMs })),
    runMonitoringProbe("heartbeat_missing", nowMs, async () => evaluateHeartbeats({ facts: await probes.heartbeats(), nowMs, ownerThresholdMs: thresholds.ownerHeartbeatMs, clientThresholdMs: thresholds.clientHeartbeatMs })),
    runMonitoringProbe("disk_low", nowMs, async () => evaluateDisk({ space: await probes.diskSpace(), nowMs, warnFreePercent: thresholds.diskWarnFreePercent, criticalFreePercent: thresholds.diskCriticalFreePercent })),
    runMonitoringProbe("backup_failed", nowMs, async () => evaluateBackup({ read: await probes.backupStatus(), nowMs, staleAfterMs: thresholds.backupStaleMs })),
    runMonitoringProbe("orphaned_paid_resource", nowMs, async () => evaluateOrphans({ orphanCount: await probes.findOrphans(), nowMs }))
  ]);
  const alerts: MonitoringAlert[] = results.flatMap((result) => (result.state === "alerts" ? result.alerts : []));
  const status = alerts.some((alert) => alert.severity === "critical") ? "failing" : alerts.length > 0 ? "degraded" : "ok";
  return { status, alerts };
}
