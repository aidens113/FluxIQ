import { describe, expect, it } from "vitest";
import { evaluateHeartbeats } from "../../index";

const base = { nowMs: 10_000_000, ownerThresholdMs: 60_000, clientThresholdMs: 120_000 };

describe("evaluateHeartbeats", () => {
  it("is not configured with neither source", () => expect(evaluateHeartbeats({ ...base, facts: { ownerRenewedAtMs: null, clientLastSeenAtMs: null } })).toEqual({ state: "not-configured" }));
  it("raises for an owner that stopped renewing and clears when it renews", () => {
    expect(evaluateHeartbeats({ ...base, facts: { ownerRenewedAtMs: 9_000_000, clientLastSeenAtMs: null } })).toEqual({ state: "alerts", alerts: [{ kind: "heartbeat_missing", severity: "critical", since: new Date(9_000_000).toISOString(), code: "owner_not_renewing" }] });
    expect(evaluateHeartbeats({ ...base, facts: { ownerRenewedAtMs: 9_990_000, clientLastSeenAtMs: null } })).toEqual({ state: "ok" });
  });
  it("counts silent enrolled clients and clears when they report", () => {
    expect(evaluateHeartbeats({ ...base, facts: { ownerRenewedAtMs: 9_990_000, clientLastSeenAtMs: [1_000_000, 2_000_000, 9_990_000] } })).toEqual({ state: "alerts", alerts: [{ kind: "heartbeat_missing", severity: "warning", since: new Date(1_000_000).toISOString(), code: "clients_not_reporting", count: 2 }] });
    expect(evaluateHeartbeats({ ...base, facts: { ownerRenewedAtMs: 9_990_000, clientLastSeenAtMs: [9_950_000] } })).toEqual({ state: "ok" });
  });
});
