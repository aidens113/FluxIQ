import { describe, expect, it } from "vitest";
import { evaluateBackup } from "../../index";
import type { BackupStatus } from "../../index";

const now = Date.parse("2026-12-07T12:00:00Z");
const base = { nowMs: now, staleAfterMs: 26 * 3_600_000 };
const status = (over: Partial<BackupStatus>): { kind: "status"; status: BackupStatus } => ({ kind: "status", status: { schema: 1, lastAttemptAt: "2026-12-07T11:00:00Z", lastSuccessAt: "2026-12-07T11:00:00Z", lastFailure: null, ...over } });

describe("evaluateBackup", () => {
  it("is not configured when no worker wrote a status", () => expect(evaluateBackup({ ...base, read: { kind: "missing" } })).toEqual({ state: "not-configured" }));
  it("is ok after a recent success", () => expect(evaluateBackup({ ...base, read: status({}) })).toEqual({ state: "ok" }));
  it("raises backup_failed for a failure after the last success and clears on the next success", () => {
    const failed = status({ lastFailure: { at: "2026-12-07T11:30:00Z", code: "disk_full" } });
    expect(evaluateBackup({ ...base, read: failed })).toEqual({ state: "alerts", alerts: [{ kind: "backup_failed", severity: "critical", since: "2026-12-07T11:30:00Z", code: "disk_full" }] });
    expect(evaluateBackup({ ...base, read: status({ lastSuccessAt: "2026-12-07T11:45:00Z", lastFailure: { at: "2026-12-07T11:30:00Z", code: "disk_full" } }) })).toEqual({ state: "ok" });
  });
  it("carries no code that could hold a path or message", () => {
    const result = evaluateBackup({ ...base, read: status({ lastFailure: { at: "2026-12-07T11:30:00Z", code: "C:\\secret\\path failed" } }) });
    expect(JSON.stringify(result)).not.toContain("secret");
  });
  it("raises backup_stale without a recent success and when none ever happened", () => {
    expect(evaluateBackup({ ...base, read: status({ lastSuccessAt: "2026-12-05T00:00:00Z" }) })).toEqual({ state: "alerts", alerts: [{ kind: "backup_stale", severity: "warning", since: "2026-12-05T00:00:00Z", code: "no_recent_success" }] });
    expect(evaluateBackup({ ...base, read: status({ lastSuccessAt: null }) })).toMatchObject({ state: "alerts", alerts: [{ kind: "backup_stale", code: "never_succeeded" }] });
  });
  it("alerts on a status file it cannot use", () => expect(evaluateBackup({ ...base, read: { kind: "unreadable" } })).toMatchObject({ state: "alerts", alerts: [{ kind: "backup_failed", code: "status_unreadable" }] }));
});
