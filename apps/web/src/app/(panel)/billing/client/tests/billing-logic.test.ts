import { describe, expect, it } from "vitest";
import { cloudBrowsersHeld } from "../cloud-browsers-held";
import { describeBillingState } from "../describe-billing-state";
import { formatBytes, formatDuration } from "../format";
import { summarizeMonthUsage } from "../summarize-month-usage";
import type { BillingAccount } from "../types";

const DAY = 86_400_000;

function account(overrides: Partial<BillingAccount>): BillingAccount {
  return { state: "active", plan: { id: "team", name: "Team" }, grants: [], seats: { limit: 5, used: 2 }, usage: { fromMs: 0, toMs: 30 * DAY, rows: [] }, ...overrides };
}

describe("describeBillingState", () => {
  it("says each state in one plain sentence", () => {
    expect(describeBillingState(account({ state: "active" }), null)).toMatchObject({ tone: "ok", label: "Active" });
    expect(describeBillingState(account({ state: "checkout-pending" }), null).sentence).toContain("waiting for payment");
    expect(describeBillingState(account({ state: "suspended" }), null).tone).toBe("danger");
    expect(describeBillingState(account({ state: "restricted" }), null).label).toBe("On hold");
  });

  it("names the grace end, the period end and the retention end", () => {
    const grace = Date.UTC(2027, 0, 20);
    expect(describeBillingState(account({ state: "past-due", graceEndsAt: grace }), null).sentence).toContain("keeps working until");
    expect(describeBillingState(account({ state: "cancel-at-period-end" }), Date.UTC(2027, 1, 1)).sentence).toContain("ends on");
    expect(describeBillingState(account({ state: "cancel-at-period-end" }), null).sentence).toContain("end of this billing period");
    expect(describeBillingState(account({ state: "ended", retentionEndsAt: Date.UTC(2027, 2, 1) }), null).sentence).toContain("data is kept until");
  });

  it("uses no em dashes", () => {
    for (const state of ["none", "checkout-pending", "active", "past-due", "suspended", "cancel-at-period-end", "ended", "restricted", "other"]) {
      expect(describeBillingState(account({ state }), null).sentence).not.toContain("\u2014");
    }
  });
});

describe("what the plan holds and used", () => {
  it("counts the cloud browsers of dedicated grants only", () => {
    expect(cloudBrowsersHeld([{ key: "cloud.dedicated", allocation: "dedicated", quantity: 2 }, { key: "seats", allocation: "control", quantity: 5 }])).toBe(2);
  });

  it("sums browser time and averages the stored data over the month so far", () => {
    const usage = { fromMs: 0, toMs: 10 * DAY, rows: [
      { meter: "dedicated-environment", unit: "ms", quantity: 3_600_000, workspaceId: "w", environmentId: "e1" },
      { meter: "dedicated-environment", unit: "ms", quantity: 1_800_000, workspaceId: "w", environmentId: "e2" },
      { meter: "storage", unit: "byte-ms", quantity: 1000 * 10 * DAY, workspaceId: "w", environmentId: null }
    ] };
    expect(summarizeMonthUsage(usage)).toEqual({ browserMs: 5_400_000, storedBytes: 1000 });
  });
});

describe("formatting", () => {
  it("writes time and sizes for a person", () => {
    expect(formatDuration(0)).toBe("0 min");
    expect(formatDuration(45 * 60_000)).toBe("45 min");
    expect(formatDuration(3_600_000)).toBe("1 h");
    expect(formatDuration(3_600_000 * 12 + 30 * 60_000)).toBe("12 h 30 min");
    expect(formatBytes(0)).toBe("0 bytes");
    expect(formatBytes(1_500_000)).toBe("1.5 MB");
  });
});
