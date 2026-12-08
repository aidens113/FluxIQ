import { describe, expect, it } from "vitest";
import { currentMonthKey } from "../current-month-key";
import { describeRunStatus } from "../describe-run-status";
import { flattenRuns } from "../flatten-runs";
import { formatUsd } from "../format";
import { parseLimitForm } from "../parse-limit-form";
import type { WorkspaceUsage } from "../types";

const usage: WorkspaceUsage = {
  month: "2027-01", fromMs: 0, toMs: 1, currency: "USD", estimated: true, estimatedCostUsd: 0.3, runCount: 3, runsWithoutCost: 1,
  projects: [{ projectId: "p", name: "Shop", runCount: 3, estimatedCostUsd: 0.3, flows: [
    { flowId: "f1", name: "Prices", runCount: 2, estimatedCostUsd: 0.2, creationEstimatedCostUsd: null, runs: [
      { runId: "r1", status: "completed", atMs: 100, estimatedCostUsd: 0.1, costRecorded: true },
      { runId: "r3", status: "failed", atMs: 300, estimatedCostUsd: 0.1, costRecorded: true }
    ] },
    { flowId: "f2", name: "Stock", runCount: 1, estimatedCostUsd: 0.1, creationEstimatedCostUsd: 0.5, runs: [{ runId: "r2", status: "running", atMs: 200, estimatedCostUsd: 0, costRecorded: false }] }
  ] }]
};

describe("usage figures", () => {
  it("lists every run newest first with its Flow and project", () => {
    expect(flattenRuns(usage).map((run) => [run.runId, run.flowName, run.projectName])).toEqual([["r3", "Prices", "Shop"], ["r2", "Stock", "Shop"], ["r1", "Prices", "Shop"]]);
  });

  it("writes dollars and the UTC month key", () => {
    expect(formatUsd(0)).toBe("$0");
    expect(formatUsd(0.0042)).toBe("$0.0042");
    expect(formatUsd(12.3)).toBe("$12.30");
    expect(currentMonthKey(Date.UTC(2027, 0, 31, 23, 59))).toBe("2027-01");
    expect(currentMonthKey(Date.UTC(2027, 11, 1))).toBe("2027-12");
  });

  it("gives a run's status a tone", () => {
    expect(describeRunStatus("completed").tone).toBe("ok");
    expect(describeRunStatus("failed").tone).toBe("danger");
    expect(describeRunStatus("needs_you")).toEqual({ tone: "neutral", label: "needs you" });
  });
});

describe("parseLimitForm", () => {
  const values = { keyId: " key-1 ", scopeKind: "team" as const, scopeId: " t1 ", amount: "25" };

  it("builds a create or a change", () => {
    expect(parseLimitForm(values, null)).toEqual({ ok: true, change: { kind: "create", keyId: "key-1", scope: { kind: "team", teamId: "t1" }, monthlyLimitUsd: 25 } });
    expect(parseLimitForm({ ...values, scopeKind: "person" }, null)).toMatchObject({ ok: true, change: { scope: { kind: "person", userId: "t1" } } });
    expect(parseLimitForm({ keyId: "", scopeKind: "team", scopeId: "", amount: "5" }, "lim-1")).toEqual({ ok: true, change: { kind: "change", limitId: "lim-1", monthlyLimitUsd: 5 } });
  });

  it("says what to fix", () => {
    expect(parseLimitForm({ ...values, amount: "" }, null)).toMatchObject({ ok: false, error: "Enter a monthly limit above 0." });
    expect(parseLimitForm({ ...values, amount: "-3" }, null)).toMatchObject({ ok: false });
    expect(parseLimitForm({ ...values, keyId: " " }, null)).toMatchObject({ ok: false, error: expect.stringContaining("model key") });
    expect(parseLimitForm({ ...values, scopeId: "" }, null)).toMatchObject({ ok: false, error: expect.stringContaining("team") });
  });
});
