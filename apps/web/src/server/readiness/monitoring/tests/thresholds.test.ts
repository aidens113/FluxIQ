import { describe, expect, it } from "vitest";
import { DEFAULT_MONITORING_THRESHOLDS, resolveMonitoringThresholds } from "../../index";

describe("resolveMonitoringThresholds", () => {
  it("uses the defaults, and a positive number from the environment", () => {
    expect(resolveMonitoringThresholds({})).toEqual(DEFAULT_MONITORING_THRESHOLDS);
    expect(resolveMonitoringThresholds({ FLUXIQ_MONITORING_QUEUE_AGE_MS: "1000", FLUXIQ_MONITORING_DISK_WARN_FREE_PERCENT: "30" })).toMatchObject({ queueAgeMs: 1000, diskWarnFreePercent: 30 });
  });
  it("ignores values that are not positive numbers", () => expect(resolveMonitoringThresholds({ FLUXIQ_MONITORING_QUEUE_AGE_MS: "0", FLUXIQ_MONITORING_BACKUP_STALE_MS: "soon" })).toEqual(DEFAULT_MONITORING_THRESHOLDS));
});
