import { describe, expect, it } from "vitest";
import { parseBackupStatus } from "../../index";

describe("parseBackupStatus", () => {
  it("reads the documented shape", () => {
    const text = JSON.stringify({ schema: 1, lastAttemptAt: "2026-12-07T11:00:00Z", lastSuccessAt: null, lastFailure: { at: "2026-12-07T11:00:00Z", code: "x" } });
    expect(parseBackupStatus(text)).toMatchObject({ kind: "status", status: { lastSuccessAt: null, lastFailure: { code: "x" } } });
  });
  it.each(["not json", "null", JSON.stringify({ schema: 2 }), JSON.stringify({ schema: 1, lastAttemptAt: "x", lastSuccessAt: null, lastFailure: null }), JSON.stringify({ schema: 1, lastAttemptAt: "2026-12-07T11:00:00Z", lastSuccessAt: null })])("refuses %s", (text) => expect(parseBackupStatus(text)).toEqual({ kind: "unreadable" }));
});
