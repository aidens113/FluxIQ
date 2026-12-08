// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { CommerceUsageConflictError, SQLiteCommerceUsageLedger } from "../index.ts";
import type { CommerceUsageEvent } from "../index.ts";

const roots: string[] = [];
const ledgers: SQLiteCommerceUsageLedger[] = [];
afterEach(async () => {
  await Promise.all(ledgers.splice(0).map((ledger) => ledger.close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function opened(rootDir?: string): Promise<{ ledger: SQLiteCommerceUsageLedger; rootDir: string }> {
  const dir = rootDir ?? await mkdtemp(path.join(os.tmpdir(), "fluxiq-usage-"));
  if (rootDir === undefined) roots.push(dir);
  const ledger = new SQLiteCommerceUsageLedger({ rootDir: dir, now: () => 9_000 });
  ledgers.push(ledger);
  return { ledger, rootDir: dir };
}

function event(eventId: string, overrides: Partial<CommerceUsageEvent> = {}): CommerceUsageEvent {
  return {
    eventId, accountId: "account-a", workspaceId: "workspace-a", environmentId: "env-a", runId: null,
    meter: "dedicated-environment", unit: "ms", quantity: 60_000, intervalStartMs: 1_000, intervalEndMs: 61_000, priceVersion: "v1", source: "sampler", poolId: "pool-a", poolOwner: "install", chargeable: true,
    ...overrides
  };
}

it("records an event once and answers a repeat as a duplicate, across reopen", async () => {
  const { ledger, rootDir } = await opened();
  expect(await ledger.append(event("e1"))).toEqual({ duplicate: false });
  expect(await ledger.append(event("e1"))).toEqual({ duplicate: true });
  const reopened = (await opened(rootDir)).ledger;
  expect(await reopened.append(event("e1"))).toEqual({ duplicate: true });
  expect(await reopened.get("e1")).toEqual(event("e1"));
  expect(await reopened.get("missing")).toBeNull();
});

it("refuses a changed event under a recorded id and keeps the first", async () => {
  const { ledger } = await opened();
  await ledger.append(event("e1"));
  await expect(ledger.append(event("e1", { quantity: 1 }))).rejects.toBeInstanceOf(CommerceUsageConflictError);
  expect((await ledger.get("e1"))?.quantity).toBe(60_000);
});

it("summarizes per meter, workspace and environment inside the range, one account only", async () => {
  const { ledger } = await opened();
  await ledger.append(event("e1"));
  await ledger.append(event("e2", { intervalStartMs: 61_000, intervalEndMs: 121_000, quantity: 30_000 }));
  await ledger.append(event("e3", { environmentId: "env-b", intervalStartMs: 61_000, intervalEndMs: 121_000, quantity: 5 }));
  await ledger.append(event("s1", { meter: "storage", unit: "byte-ms", environmentId: null, quantity: 1_000_000, poolId: null, poolOwner: "none", chargeable: false }));
  await ledger.append(event("late", { intervalStartMs: 500_000, intervalEndMs: 560_000 }));
  await ledger.append(event("other", { accountId: "account-b" }));
  const rows = await ledger.summarize({ accountId: "account-a", fromMs: 0, toMs: 200_000 });
  expect(rows).toHaveLength(3);
  expect(rows).toContainEqual({ meter: "dedicated-environment", unit: "ms", quantity: 90_000, workspaceId: "workspace-a", environmentId: "env-a", poolOwner: "install", chargeable: true });
  expect(rows).toContainEqual({ meter: "dedicated-environment", unit: "ms", quantity: 5, workspaceId: "workspace-a", environmentId: "env-b", poolOwner: "install", chargeable: true });
  expect(rows).toContainEqual({ meter: "storage", unit: "byte-ms", quantity: 1_000_000, workspaceId: "workspace-a", environmentId: null, poolOwner: "none", chargeable: false });
  expect(await ledger.summarize({ accountId: "account-a", fromMs: 61_000, toMs: 62_000 })).toHaveLength(2);
  expect(await ledger.summarize({ accountId: "nobody", fromMs: 0, toMs: 1e9 })).toEqual([]);
});

it("splits chargeable from recorded-only running time of one environment", async () => {
  const { ledger } = await opened();
  await ledger.append(event("e1"));
  await ledger.append(event("e2", { intervalStartMs: 61_000, intervalEndMs: 121_000, quantity: 7, poolId: "own", poolOwner: "workspace", chargeable: false }));
  const rows = await ledger.summarize({ accountId: "account-a", fromMs: 0, toMs: 200_000 });
  expect(rows).toHaveLength(2);
  expect(rows).toContainEqual(expect.objectContaining({ poolOwner: "install", chargeable: true, quantity: 60_000 }));
  expect(rows).toContainEqual(expect.objectContaining({ poolOwner: "workspace", chargeable: false, quantity: 7 }));
});

it("corrects a figure with a negative adjustment event, and refuses a negative one from any other source", async () => {
  const { ledger } = await opened();
  await ledger.append(event("e1"));
  await ledger.append(event("fix-1", { source: "adjustment", quantity: -10_000 }));
  expect((await ledger.summarize({ accountId: "account-a", fromMs: 0, toMs: 100_000 }))[0]?.quantity).toBe(50_000);
  await expect(ledger.append(event("bad", { quantity: -1 }))).rejects.toThrow(TypeError);
});

it("validates the event shape", async () => {
  const { ledger } = await opened();
  await expect(ledger.append(event("x", { unit: "byte-ms" }))).rejects.toThrow(/measured in ms/u);
  await expect(ledger.append(event("x", { intervalEndMs: 0 }))).rejects.toThrow(TypeError);
  await expect(ledger.append(event("", {}))).rejects.toThrow(TypeError);
  await expect(ledger.append(event("x", { quantity: Number.NaN }))).rejects.toThrow(TypeError);
  await expect(ledger.append(event("x", { poolOwner: "workspace", chargeable: true }))).rejects.toThrow(/install compute/u);
  await expect(ledger.append(event("x", { poolOwner: "other" as "install" }))).rejects.toThrow(TypeError);
});
