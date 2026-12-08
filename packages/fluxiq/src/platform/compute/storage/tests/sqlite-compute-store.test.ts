// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ComputeHost, ComputePlacement } from "../../model/index.ts";
import { TEST_FACTS } from "../../tests/test-credential-deps.ts";
import { SQLiteComputeStore } from "../index.ts";

let dir = "";
let store: SQLiteComputeStore;
let now = 1_000;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "fluxiq-compute-store-"));
  store = new SQLiteComputeStore({ rootDir: dir, now: () => now });
});

afterEach(async () => {
  await store.close();
  await rm(dir, { recursive: true, force: true });
});

function host(hostId: string): Omit<ComputeHost, "poolId" | "tokenId"> {
  return { hostId, installId: "install", origin: "https://app.example.org", publicKey: `key-${hostId}`, facts: TEST_FACTS, confirmed: null, connection: "joining", draining: false, suspectReason: null, revokedAtMs: null, servingWorkspaceId: null, machineId: null, joinedFrom: "test", joinedAtMs: now, lastSeenAtMs: null, credentialCounter: 0 };
}

async function token(tokenId: string, change: { uses?: number; machineOperationId?: string } = {}): Promise<void> {
  await store.createToken({ tokenId, digest: `digest-${tokenId}`, poolId: "pool", workspaceId: null, usesLeft: change.uses ?? 1, expiresAtMs: now + 60_000, createdBy: "admin", createdAtMs: now, revokedAtMs: null, machineOperationId: change.machineOperationId ?? null });
}

function placement(change: Partial<ComputePlacement> = {}): ComputePlacement {
  return { environmentId: "env-1", workspaceId: "ws", accountId: "acct", hostId: "host-1", poolId: "pool", epoch: 1, limits: { memoryBytes: 1, cpus: 1, diskBytes: 1 }, phase: "reserved", sinceMs: now, ...change };
}

describe("the host registry half", () => {
  it("spends one use of a token per enrolment and refuses it once used, revoked or expired", async () => {
    await token("t1", { uses: 2 });
    expect(await store.enrolHost({ tokenDigest: "digest-t1", nowMs: now, host: host("h1") })).toMatchObject({ ok: true, host: { poolId: "pool", tokenId: "t1" } });
    expect(await store.enrolHost({ tokenDigest: "digest-t1", nowMs: now, host: host("h2") })).toMatchObject({ ok: true });
    expect(await store.enrolHost({ tokenDigest: "digest-t1", nowMs: now, host: host("h3") })).toEqual({ ok: false, reason: "token-invalid" });
    await token("t2");
    await store.revokeToken("t2", now);
    expect(await store.enrolHost({ tokenDigest: "digest-t2", nowMs: now, host: host("h4") })).toEqual({ ok: false, reason: "token-invalid" });
    await token("t3");
    expect(await store.enrolHost({ tokenDigest: "digest-t3", nowMs: now + 60_000, host: host("h5") })).toEqual({ ok: false, reason: "token-invalid" });
  });

  it("gives a machine Core created the machine its operation recorded", async () => {
    await store.putMachineOperation({ operationId: "op-1", poolId: "pool", kind: "create", machineId: "vm-1", state: "done", tokenId: "t1", createdAtMs: now, error: null });
    await token("t1", { machineOperationId: "op-1" });
    expect(await store.enrolHost({ tokenDigest: "digest-t1", nowMs: now, host: host("h1") })).toMatchObject({ ok: true, host: { machineId: "vm-1" } });
  });

  it("moves a host's credential counter only from the counter it expects, once (M6)", async () => {
    await token("t1");
    await store.enrolHost({ tokenDigest: "digest-t1", nowMs: now, host: host("h1") });
    const credential = (digest: string, counter: number) => ({ digest, hostId: "h1", counter, issuedAtMs: now, expiresAtMs: now + 1000, revokedAtMs: null });
    const both = await Promise.all([store.advanceCredential({ expectedCounter: 0, credential: credential("c-a", 1) }), store.advanceCredential({ expectedCounter: 0, credential: credential("c-b", 1) })]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect((await store.getHost("h1"))?.credentialCounter).toBe(1);
    await store.revokeHost("h1", now);
    expect(await store.advanceCredential({ expectedCounter: 1, credential: credential("c-c", 2) })).toBe(false);
    const kept = [await store.findCredential("c-a"), await store.findCredential("c-b")].filter((found) => found !== null);
    expect(kept.every((found) => found!.revokedAtMs !== null)).toBe(true);
    expect((await store.updateHost("h1", { connection: "online" }))?.revokedAtMs).not.toBeNull();
  });

  it("refuses a replayed nonce until it expires", async () => {
    expect(await store.consumeNonce("n1", now + 100, now)).toBe(true);
    expect(await store.consumeNonce("n1", now + 100, now)).toBe(false);
    expect(await store.consumeNonce("n1", now + 300, now + 200)).toBe(true);
  });

  it("lists a host's activity newest first, a page at a time", async () => {
    for (let index = 0; index < 5; index += 1) await store.recordActivity({ hostId: "h1", atMs: 100 + index, kind: "k", detail: `d${index}`, ok: true });
    await store.recordActivity({ hostId: "h2", atMs: 500, kind: "k", detail: "other", ok: true });
    const first = await store.listActivity("h1", { limit: 2 });
    expect(first.map((entry) => entry.detail)).toEqual(["d4", "d3"]);
    expect((await store.listActivity("h1", { beforeMs: first[1]!.atMs, limit: 10 })).map((entry) => entry.detail)).toEqual(["d2", "d1", "d0"]);
  });
});

describe("the fleet half", () => {
  it("moves an environment's epoch only upward, and keeps stale copies after the environment is removed", async () => {
    await store.ensureEnvironment({ environmentId: "env-1", workspaceId: "ws", accountId: "acct", epoch: 0, createdAtMs: now });
    expect(await store.ensureEnvironment({ environmentId: "env-1", workspaceId: "other", accountId: "x", epoch: 9, createdAtMs: now })).toMatchObject({ workspaceId: "ws", epoch: 0 });
    expect(await Promise.all([store.nextEpoch("env-1"), store.nextEpoch("env-1")])).toEqual(expect.arrayContaining([1, 2]));
    expect(await store.nextEpoch("missing")).toBeNull();
    await store.recordStaleCopy({ hostId: "host-1", environmentId: "env-1", epoch: 1, sinceMs: now });
    await store.swapPlacement("env-1", null, placement());
    await store.removeEnvironment("env-1");
    expect(await store.getEnvironment("env-1")).toBeNull();
    expect(await store.getPlacement("env-1")).toBeNull();
    expect(await store.listStaleCopies("host-1")).toEqual([{ hostId: "host-1", environmentId: "env-1", epoch: 1, sinceMs: now }]);
  });

  it("writes a placement only while it is still what the caller saw", async () => {
    expect(await store.swapPlacement("env-1", null, placement())).toBe(true);
    expect(await store.swapPlacement("env-1", null, placement())).toBe(false);
    expect(await store.swapPlacement("env-1", { epoch: 2, phase: "reserved", hostId: "host-1" }, placement({ phase: "starting" }))).toBe(false);
    expect(await store.swapPlacement("env-1", { epoch: 1, phase: "reserved", hostId: "host-1" }, placement({ phase: "starting", epoch: 2 }))).toBe(true);
    expect(await store.listPlacements({ hostId: "host-1" })).toHaveLength(1);
    expect(await store.listPlacements({ workspaceId: "ws-other" })).toEqual([]);
    expect(await store.swapPlacement("env-1", { epoch: 2, phase: "starting", hostId: "host-1" }, null)).toBe(true);
    expect(await store.getPlacement("env-1")).toBeNull();
  });

  it("refuses a create operation id taken by another pool, and keeps an idempotent answer under its first kind", async () => {
    const create = { operationId: "op-1", poolId: "pool-a", kind: "create" as const, machineId: null, state: "intended" as const, tokenId: null, createdAtMs: now, error: null };
    expect(await store.putMachineOperation(create)).toBe(true);
    expect(await store.putMachineOperation({ ...create, machineId: "vm-1", state: "done" })).toBe(true);
    expect(await store.putMachineOperation({ ...create, poolId: "pool-b" })).toBe(false);
    expect(await store.putAnswer("op-x", "drain", { ok: 1 })).toEqual({ kind: "drain", answer: { ok: 1 } });
    expect(await store.putAnswer("op-x", "delete", { ok: 2 })).toEqual({ kind: "drain", answer: { ok: 1 } });
  });

  it("makes the install's identity once", async () => {
    let made = 0;
    const create = async () => {
      made += 1;
      return { installId: `install-${made}`, sealedSecret: { dataKey: { version: 1 as const, providerId: "test", keyId: "k", ciphertext: "c", iv: "i", tag: "t" }, ciphertext: "c", iv: "i", tag: "t" } };
    };
    const first = await store.installIdentity(create);
    const again = await store.installIdentity(create);
    expect(again.installId).toBe(first.installId);
    expect(made).toBe(1);
  });
});
