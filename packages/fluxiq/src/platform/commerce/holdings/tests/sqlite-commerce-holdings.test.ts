// @fluxiq-test-group real-sql
import { mkdtemp, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { SQLiteCommerceHoldings } from "../index.ts";

const roots: string[] = [];
const opened: SQLiteCommerceHoldings[] = [];

afterEach(async () => {
  // Holdings keep their connection between operations: each is closed before its files are removed.
  await Promise.all(opened.splice(0).map((holdings) => holdings.close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 })));
});

async function root(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-holdings-"));
  roots.push(dir);
  return dir;
}

/** The engine's record of what each account holds, as the environment store would answer it. */
function engine(delayMs = 0) {
  const held = new Map<string, string[]>();
  const listHeld = async (accountId: string) => {
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    return [...(held.get(accountId) ?? [])];
  };
  return { held, listHeld };
}

function open(rootDir: string, listHeld: (accountId: string) => Promise<readonly string[]>): SQLiteCommerceHoldings {
  const holdings = new SQLiteCommerceHoldings({ rootDir, listHeld, now: () => 1_000 });
  opened.push(holdings);
  return holdings;
}

it("admits up to the limit, a held target again, and counts the engine's records with the claims", async () => {
  const dir = await root();
  const source = engine();
  source.held.set("account-a", ["env-recorded"]);
  const holdings = open(dir, source.listHeld);
  expect(await holdings.claim({ accountId: "account-a", targetId: "env-1", limit: 2 })).toBe(true);
  expect(await holdings.claim({ accountId: "account-a", targetId: "env-2", limit: 2 })).toBe(false);
  expect(await holdings.claim({ accountId: "account-a", targetId: "env-1", limit: 2 })).toBe(true);
  expect(await holdings.claim({ accountId: "account-a", targetId: "env-recorded", limit: 2 })).toBe(true);
  // Another account's holdings are its own.
  expect(await holdings.claim({ accountId: "account-b", targetId: "env-9", limit: 1 })).toBe(true);
  expect(await holdings.listClaims("account-a")).toEqual([{ accountId: "account-a", targetId: "env-1", claimedAtMs: 1_000 }]);
});

it("hands a claim over to the engine's record with no gap, and frees the unit when the allocation was refused", async () => {
  const dir = await root();
  const source = engine();
  const holdings = open(dir, source.listHeld);
  expect(await holdings.claim({ accountId: "account-a", targetId: "env-1", limit: 1 })).toBe(true);
  // The allocation is recorded, then the claim settles: the record counts it from then on.
  source.held.set("account-a", ["env-1"]);
  await holdings.settle("account-a", "env-1");
  await holdings.settle("account-a", "env-1");
  expect(await holdings.listClaims("account-a")).toEqual([]);
  expect(await holdings.claim({ accountId: "account-a", targetId: "env-2", limit: 1 })).toBe(false);
  // A refused allocation: settled with no record, so the unit is free again.
  source.held.set("account-a", []);
  expect(await holdings.claim({ accountId: "account-a", targetId: "env-2", limit: 1 })).toBe(true);
  await holdings.settle("account-a", "env-2");
  expect(await holdings.claim({ accountId: "account-a", targetId: "env-3", limit: 1 })).toBe(true);
});

it("keeps unsettled claims across a restart", async () => {
  const dir = await root();
  const source = engine();
  const first = open(dir, source.listHeld);
  expect(await first.claim({ accountId: "account-a", targetId: "env-1", limit: 1 })).toBe(true);
  await first.close();
  const restarted = open(dir, source.listHeld);
  expect(await restarted.listClaims("account-a")).toEqual([{ accountId: "account-a", targetId: "env-1", claimedAtMs: 1_000 }]);
  expect(await restarted.claim({ accountId: "account-a", targetId: "env-2", limit: 1 })).toBe(false);
  // The claimed target, retried after the restart, is admitted again without counting twice.
  expect(await restarted.claim({ accountId: "account-a", targetId: "env-1", limit: 1 })).toBe(true);
});

it("admits exactly one of two holdings on one file racing for the last unit, as two processes would", async () => {
  const dir = await root();
  // A second path to the same directory: each path has its own in-process operation queue, so only
  // SQLite's write lock (BEGIN IMMEDIATE) orders the two holdings, exactly as it orders two processes.
  const alias = path.join(await root(), "alias");
  await symlink(dir, alias, process.platform === "win32" ? "junction" : "dir");
  // The engine answers slowly, so without the write lock both claims would read an empty account.
  const source = engine(50);
  const one = open(dir, source.listHeld);
  const two = open(alias, source.listHeld);
  for (let round = 0; round < 3; round += 1) {
    const accountId = `account-${round}`;
    const decisions = await Promise.all([
      one.claim({ accountId, targetId: "env-1", limit: 1 }),
      two.claim({ accountId, targetId: "env-2", limit: 1 })
    ]);
    expect(decisions.filter(Boolean)).toHaveLength(1);
    expect(await one.listClaims(accountId)).toHaveLength(1);
  }
});

it("records nothing when the engine's record cannot be read, and refuses malformed claims", async () => {
  const dir = await root();
  const holdings = open(dir, async () => { throw new Error("Environment store unavailable"); });
  await expect(holdings.claim({ accountId: "account-a", targetId: "env-1", limit: 1 })).rejects.toThrow("Environment store unavailable");
  expect(await holdings.listClaims("account-a")).toEqual([]);
  await expect(holdings.claim({ accountId: "", targetId: "env-1", limit: 1 })).rejects.toThrow(TypeError);
  await expect(holdings.claim({ accountId: "account-a", targetId: "env-1", limit: 1.5 })).rejects.toThrow(TypeError);
});
