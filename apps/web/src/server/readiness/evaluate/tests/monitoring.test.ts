import { describe, expect, it } from "vitest";
import { DEFAULT_MONITORING_THRESHOLDS, evaluateMonitoring, type MonitoringProbes } from "../../index";

const quiet: MonitoringProbes = {
  environmentTransitions: async () => null,
  oldestWaitingSinceMs: async () => undefined,
  heartbeats: async () => ({ ownerRenewedAtMs: null, clientLastSeenAtMs: null }),
  diskSpace: async () => null,
  backupStatus: async () => ({ kind: "missing" }),
  findOrphans: async () => null
};
const run = (probes: Partial<MonitoringProbes>) => evaluateMonitoring({ probes: { ...quiet, ...probes }, thresholds: DEFAULT_MONITORING_THRESHOLDS, nowMs: 100_000_000 });

describe("evaluateMonitoring", () => {
  it("is ok when every probe is not configured", async () => expect(await run({})).toEqual({ status: "ok", alerts: [] }));
  it("is degraded for a warning and failing for a critical alert, and recovers", async () => {
    expect((await run({ oldestWaitingSinceMs: async () => 1 })).status).toBe("degraded");
    expect((await run({ findOrphans: async () => 1 })).status).toBe("failing");
    expect((await run({ findOrphans: async () => 0 })).status).toBe("ok");
  });
  it("turns a probe that throws into an alert without its message", async () => {
    const report = await run({ diskSpace: async () => { throw new Error("EACCES /secret/path token=abc"); } });
    expect(report).toEqual({ status: "degraded", alerts: [{ kind: "disk_low", severity: "warning", since: new Date(100_000_000).toISOString(), code: "probe_failed" }] });
    expect(JSON.stringify(report)).not.toContain("secret");
  });
});
