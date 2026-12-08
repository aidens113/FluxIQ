import type { Logger } from "../log";
import type { MonitoringAlert } from "./monitoring";

/**
 * Remembers which alerts were raised and writes one line when each is raised and one when it clears,
 * carrying its kind and code only (the report to the operator has the rest).
 */
export function createMonitoringAlertLog(logger: Logger): { observe(alerts: readonly MonitoringAlert[]): void } {
  let active = new Map<string, MonitoringAlert>();
  return {
    observe(alerts) {
      const next = new Map<string, MonitoringAlert>(alerts.map((alert) => [`${alert.kind}/${alert.code}`, alert] as [string, MonitoringAlert]));
      for (const [key, alert] of next) if (!active.has(key)) logger.warn("monitoring alert raised", { kind: alert.kind, code: alert.code });
      for (const [key, alert] of active) if (!next.has(key)) logger.info("monitoring alert cleared", { kind: alert.kind, code: alert.code });
      active = next;
    }
  };
}
