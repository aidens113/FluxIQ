import { isoAt } from "../monitoring";
import type { MonitoringProbeResult } from "../monitoring";

/** The oldest waiting automation work: when it joined the queue, or null when nothing waits. */
export function evaluateQueueAge(input: { oldestWaitingSinceMs: number | null | undefined; nowMs: number; thresholdMs: number }): MonitoringProbeResult {
  if (input.oldestWaitingSinceMs === undefined) return { state: "not-configured" };
  if (input.oldestWaitingSinceMs === null || input.nowMs - input.oldestWaitingSinceMs <= input.thresholdMs) return { state: "ok" };
  return { state: "alerts", alerts: [{ kind: "queue_age", severity: "warning", since: isoAt(input.oldestWaitingSinceMs), code: "oldest_work_waiting_too_long" }] };
}
