import { describe, expect, it } from "vitest";
import { formatAge, formatBytes } from "../format";
import { hostStatus } from "../host-status";
import { emptyPoolForm, poolBodyOf, poolFormOf } from "../pool-form";
import type { PoolRow } from "../types";

const HOST = { connection: "online", draining: false, suspectReason: null, needsUpdate: false } as const;

describe("a host's one status", () => {
  it("shows the worst thing true of it", () => {
    expect(hostStatus(HOST)).toBe("online");
    expect(hostStatus({ ...HOST, needsUpdate: true })).toBe("needs update");
    expect(hostStatus({ ...HOST, needsUpdate: true, draining: true })).toBe("draining");
    expect(hostStatus({ ...HOST, connection: "reconnecting", draining: true })).toBe("reconnecting");
    expect(hostStatus({ ...HOST, connection: "offline" })).toBe("offline");
    expect(hostStatus({ ...HOST, connection: "joining" })).toBe("joining");
    expect(hostStatus({ ...HOST, connection: "offline", suspectReason: "a second connection" })).toBe("suspect");
  });
});

describe("plain numbers", () => {
  it("writes bytes and ages in words", () => {
    expect(formatBytes(16e9)).toBe("16 GB");
    expect(formatBytes(1_500_000)).toBe("1.5 MB");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatAge(null, 10)).toBe("never");
    expect(formatAge(1000, 3000)).toBe("just now");
    expect(formatAge(0, 5 * 60_000)).toBe("5 minutes ago");
    expect(formatAge(0, 3 * 3_600_000)).toBe("3 hours ago");
  });
});

describe("the pool form", () => {
  it("builds the request body for an enrolled pool, in bytes", () => {
    const form = { ...emptyPoolForm("enrolled"), name: " Office ", max: "6", privateRanges: "10.0.0.0/8, 192.168.0.0/16" };
    const built = poolBodyOf(form, "");
    expect(built).toEqual({ ok: true, body: expect.objectContaining({ name: "Office", kind: "enrolled", min: 0, max: 6, hostReserve: { memoryBytes: 1e9, cpus: 1, diskBytes: 5e9 }, allowPrivateRanges: ["10.0.0.0/8", "192.168.0.0/16"] }) });
    expect((built as { body: Record<string, unknown> }).body).not.toHaveProperty("machines");
  });

  it("says what is wrong in plain words", () => {
    expect(poolBodyOf({ ...emptyPoolForm("enrolled"), name: "" }, "")).toEqual({ ok: false, error: "Give the pool a name." });
    expect(poolBodyOf({ ...emptyPoolForm("enrolled"), name: "x", min: "5", max: "2" }, "")).toMatchObject({ ok: false });
    expect(poolBodyOf({ ...emptyPoolForm("provisioned"), name: "x" }, "aws")).toMatchObject({ ok: false, error: expect.stringContaining("cloud account") });
  });

  it("builds a provisioned pool with its machines, and round-trips an existing pool", () => {
    const built = poolBodyOf({ ...emptyPoolForm("provisioned"), name: "Cloud", cloudAccountId: "acct-1", region: "us-east-1", machineType: "m5.large" }, "aws");
    expect(built).toEqual({ ok: true, body: expect.objectContaining({ machines: { provider: "aws", cloudAccountId: "acct-1", region: "us-east-1", machineType: "m5.large", diskBytes: 50e9, whenUnneeded: "stop" } }) });
    const pool: PoolRow = { poolId: "p-1", name: "Office", kind: "enrolled", source: "panel", machines: null, min: 1, max: 3, headroom: 2, quietPeriodMinutes: 15, tenancy: "one-workspace-per-host", hostReserve: { memoryBytes: 2e9, cpus: 2, diskBytes: 10e9 }, allowPrivateRanges: [] };
    const again = poolBodyOf(poolFormOf(pool), "");
    expect(again).toEqual({ ok: true, body: expect.objectContaining({ poolId: "p-1", min: 1, max: 3, headroom: 2, quietPeriodMinutes: 15, tenancy: "one-workspace-per-host", hostReserve: pool.hostReserve }) });
  });
});
