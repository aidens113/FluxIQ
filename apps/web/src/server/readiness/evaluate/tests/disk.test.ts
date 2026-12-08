import { describe, expect, it } from "vitest";
import { evaluateDisk } from "../../index";

const base = { nowMs: 5_000, warnFreePercent: 15, criticalFreePercent: 5 };
const space = (free: number) => ({ freeBytes: free, totalBytes: 100 });

describe("evaluateDisk", () => {
  it("is not configured without a reading", () => expect(evaluateDisk({ ...base, space: null })).toEqual({ state: "not-configured" }));
  it("warns, goes critical, and clears as free space returns", () => {
    expect(evaluateDisk({ ...base, space: space(10) })).toEqual({ state: "alerts", alerts: [{ kind: "disk_low", severity: "warning", since: new Date(5_000).toISOString(), code: "free_space_low" }] });
    expect(evaluateDisk({ ...base, space: space(2) })).toEqual({ state: "alerts", alerts: [{ kind: "disk_low", severity: "critical", since: new Date(5_000).toISOString(), code: "free_space_critical" }] });
    expect(evaluateDisk({ ...base, space: space(40) })).toEqual({ state: "ok" });
  });
});
