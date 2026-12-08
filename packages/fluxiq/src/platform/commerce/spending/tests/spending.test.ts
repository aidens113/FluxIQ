// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SQLiteModelSpendAuthority, SQLiteSpendingLimitStore, SpendingLimitError, SpendingStorage, spendingMonthOf } from "../index.ts";

const roots: string[] = [];
const storages: SpendingStorage[] = [];
afterEach(async () => {
  await Promise.all(storages.splice(0).map((storage) => storage.close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const JAN = Date.UTC(2027, 0, 15, 12);
const FEB = Date.UTC(2027, 1, 1, 0, 0, 1);

async function setup(clock = { nowMs: JAN }) {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-spending-"));
  roots.push(rootDir);
  const open = () => {
    const storage = new SpendingStorage({ rootDir });
    storages.push(storage);
    return storage;
  };
  const storage = open();
  const now = () => clock.nowMs;
  return { clock, limits: new SQLiteSpendingLimitStore(storage, now), authority: new SQLiteModelSpendAuthority(storage, { now }), open, now };
}

const call = (over: Partial<Parameters<SQLiteModelSpendAuthority["authorize"]>[0]> = {}) => ({ workspaceId: "ws", keyId: "key-1", userId: "ana", teamIds: ["sales"], estimatedUsd: 1, ...over });

describe("spending limits", () => {
  it("creates, changes, removes and lists limits, auditing each with who and when", async () => {
    const { limits, clock } = await setup();
    const made = await limits.createLimit({ workspaceId: "ws", keyId: "key-1", scope: { kind: "team", teamId: "sales" }, monthlyLimitUsd: 10, actorUserId: "admin" });
    clock.nowMs += 1000;
    const changed = await limits.changeLimit({ workspaceId: "ws", limitId: made.limitId, monthlyLimitUsd: 20, actorUserId: "admin-2" });
    expect(changed).toMatchObject({ monthlyLimitUsd: 20, createdBy: "admin", updatedBy: "admin-2", updatedAtMs: JAN + 1000 });
    expect(await limits.listLimits("ws")).toHaveLength(1);
    expect(await limits.listLimits("other")).toHaveLength(0);
    clock.nowMs += 1000;
    await limits.removeLimit({ workspaceId: "ws", limitId: made.limitId, actorUserId: "admin" });
    expect(await limits.listLimits("ws")).toEqual([]);
    const audit = await limits.listAudit("ws");
    expect(audit.map((entry) => [entry.action, entry.actorUserId, entry.atMs])).toEqual([["removed", "admin", JAN + 2000], ["changed", "admin-2", JAN + 1000], ["created", "admin", JAN]]);
    expect(audit[2]!.before).toBeNull();
    expect(audit[0]!.after).toBeNull();
    expect(audit[1]!.before!.monthlyLimitUsd).toBe(10);
  });

  it("refuses a second limit for the same key and scope, a missing limit, and a limit of nothing", async () => {
    const { limits } = await setup();
    const base = { workspaceId: "ws", keyId: "key-1", scope: { kind: "person", userId: "ana" } as const, monthlyLimitUsd: 5, actorUserId: "admin" };
    await limits.createLimit(base);
    await expect(limits.createLimit(base)).rejects.toMatchObject({ code: "duplicate" });
    await expect(limits.changeLimit({ workspaceId: "ws", limitId: "nope", monthlyLimitUsd: 1, actorUserId: "admin" })).rejects.toBeInstanceOf(SpendingLimitError);
    await expect(limits.createLimit({ ...base, scope: { kind: "person", userId: "bo" }, monthlyLimitUsd: 0 })).rejects.toThrow(TypeError);
    await limits.removeLimit({ workspaceId: "ws", limitId: (await limits.listLimits("ws"))[0]!.limitId, actorUserId: "admin" });
    await limits.createLimit(base);
  });
});

describe("the model spend authority", () => {
  it("allows a call under no limit and settles its cost", async () => {
    const { authority } = await setup();
    const decision = await authority.authorize(call());
    expect(decision.allowed).toBe(true);
    if (decision.allowed) await authority.record({ ...call(), actualUsd: 0.4, reservationId: decision.reservationId, runId: "r1", projectId: "p1" });
    expect(await authority.summarizeByTeam("ws", "2027-01")).toEqual([{ teamId: "sales", settledUsd: 0.4, reservedUsd: 0 }]);
  });

  it("applies a team limit to every member and a person limit to that person, the tightest deciding", async () => {
    const { authority, limits } = await setup();
    const team = await limits.createLimit({ workspaceId: "ws", keyId: "key-1", scope: { kind: "team", teamId: "sales" }, monthlyLimitUsd: 3, actorUserId: "admin" });
    const person = await limits.createLimit({ workspaceId: "ws", keyId: "key-1", scope: { kind: "person", userId: "bo" }, monthlyLimitUsd: 1.5, actorUserId: "admin" });
    const a = await authority.authorize(call({ userId: "ana", estimatedUsd: 2 }));
    if (!a.allowed) throw new Error("ana's first call should pass");
    await authority.record({ ...call(), actualUsd: 2, reservationId: a.reservationId });
    // bo is in the same team: 2 of 3 spent by ana, bo asks 1.5 -> the team limit (1 left) is tighter than bo's own (1.5 left).
    expect(await authority.authorize(call({ userId: "bo", estimatedUsd: 1.5 }))).toEqual({ allowed: false, reason: "limit-reached", limitId: team.limitId });
    // bo's own limit decides when it is the tighter one
    expect(await authority.authorize(call({ userId: "bo", teamIds: [], estimatedUsd: 2 }))).toEqual({ allowed: false, reason: "limit-reached", limitId: person.limitId });
    expect((await authority.authorize(call({ userId: "bo", estimatedUsd: 1 }))).allowed).toBe(true);
    // another key and another team are not counted
    expect((await authority.authorize(call({ keyId: "key-2", estimatedUsd: 50 }))).allowed).toBe(true);
    expect((await authority.authorize(call({ teamIds: ["ops"], userId: "cy", estimatedUsd: 50 }))).allowed).toBe(true);
  });

  it("never lets two concurrent calls both take the last of an allowance", async () => {
    const { authority, limits, open, now } = await setup();
    await limits.createLimit({ workspaceId: "ws", keyId: "key-1", scope: { kind: "team", teamId: "sales" }, monthlyLimitUsd: 1, actorUserId: "admin" });
    // two authorities on separate connections to the one file, as two processes would be
    const other = new SQLiteModelSpendAuthority(open(), { now });
    const decisions = await Promise.all([authority, other, authority, other].map((a) => a.authorize(call({ estimatedUsd: 0.6 }))));
    expect(decisions.filter((d) => d.allowed)).toHaveLength(1);
  });

  it("settles a held allowance to the actual cost, so an overestimate frees what was not spent", async () => {
    const { authority, limits } = await setup();
    await limits.createLimit({ workspaceId: "ws", keyId: "key-1", scope: { kind: "person", userId: "ana" }, monthlyLimitUsd: 1, actorUserId: "admin" });
    const first = await authority.authorize(call({ estimatedUsd: 0.9 }));
    if (!first.allowed) throw new Error("should pass");
    expect((await authority.authorize(call({ estimatedUsd: 0.5 }))).allowed).toBe(false);
    await authority.record({ ...call(), actualUsd: 0.1, reservationId: first.reservationId });
    expect((await authority.authorize(call({ estimatedUsd: 0.5 }))).allowed).toBe(true);
    const status = await authority.limitStatus("ws", "2027-01");
    expect(status[0]!.usedUsd).toBeCloseTo(0.6, 6);
  });

  it("counts actual spend past an estimate, and blocks once a limit is reached", async () => {
    const { authority, limits } = await setup();
    await limits.createLimit({ workspaceId: "ws", keyId: "key-1", scope: { kind: "person", userId: "ana" }, monthlyLimitUsd: 1, actorUserId: "admin" });
    const first = await authority.authorize(call({ estimatedUsd: 0.1 }));
    if (!first.allowed) throw new Error("should pass");
    await authority.record({ ...call(), actualUsd: 1, reservationId: first.reservationId });
    expect((await authority.authorize(call({ estimatedUsd: 0 }))).allowed).toBe(false);
  });

  it("starts each UTC month afresh", async () => {
    const { authority, limits, clock } = await setup();
    await limits.createLimit({ workspaceId: "ws", keyId: "key-1", scope: { kind: "person", userId: "ana" }, monthlyLimitUsd: 1, actorUserId: "admin" });
    await authority.record({ ...call(), actualUsd: 1 });
    expect((await authority.authorize(call())).allowed).toBe(false);
    clock.nowMs = FEB;
    expect(spendingMonthOf(FEB)).toBe("2027-02");
    expect((await authority.authorize(call())).allowed).toBe(true);
  });

  it("gives back an allowance that was released or whose call never settled", async () => {
    const { authority, limits, clock } = await setup();
    await limits.createLimit({ workspaceId: "ws", keyId: "key-1", scope: { kind: "person", userId: "ana" }, monthlyLimitUsd: 1, actorUserId: "admin" });
    const held = await authority.authorize(call({ estimatedUsd: 1 }));
    if (!held.allowed) throw new Error("should pass");
    expect((await authority.authorize(call({ estimatedUsd: 0.1 }))).allowed).toBe(false);
    await authority.release("ws", held.reservationId);
    const lost = await authority.authorize(call({ estimatedUsd: 1 }));
    expect(lost.allowed).toBe(true);
    clock.nowMs += 31 * 60_000;
    expect((await authority.authorize(call({ estimatedUsd: 1 }))).allowed).toBe(true);
  });

  it("summarizes spend by team for chargeback, with people in no team on their own line", async () => {
    const { authority } = await setup();
    await authority.record({ ...call({ teamIds: ["sales", "ops"] }), actualUsd: 2 });
    await authority.record({ ...call({ keyId: "key-2", teamIds: ["sales"] }), actualUsd: 1 });
    await authority.record({ ...call({ userId: "cy", teamIds: [] }), actualUsd: 0.5 });
    expect(await authority.summarizeByTeam("ws", "2027-01")).toEqual([
      { teamId: "sales", settledUsd: 3, reservedUsd: 0 },
      { teamId: "ops", settledUsd: 2, reservedUsd: 0 },
      { teamId: null, settledUsd: 0.5, reservedUsd: 0 }
    ]);
    expect(await authority.summarizeByTeam("ws", "2027-02")).toEqual([]);
    expect(await authority.summarizeByTeam("other", "2027-01")).toEqual([]);
    await expect(authority.summarizeByTeam("ws", "2027-1")).rejects.toThrow(TypeError);
  });
});
