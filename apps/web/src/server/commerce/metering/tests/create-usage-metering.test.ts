// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import type { CommerceUsageRunningTransition, CommerceUsageRunningTransitions } from "fluxiq/platform";
import { createUsageMetering } from "../create-usage-metering";
import type { UsageMeteringOptions } from "../types";

const MIN = 60_000;
const roots: string[] = [];
const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** A source of changes the test appends to, with a cursor that survives a restart of the recorder. */
function source() {
  const log: CommerceUsageRunningTransition[] = [];
  const port: CommerceUsageRunningTransitions = {
    async list({ afterCursor }) {
      return { cursor: String(log.length), transitions: log.slice(afterCursor === null ? 0 : Number(afterCursor)) };
    }
  };
  const change = (transitionId: string, state: "running" | "stopped", atMs: number, environmentId = "env-a") => {
    log.push({ transitionId, environmentId, accountId: "account-a", workspaceId: "workspace-a", state, atMs });
  };
  return { port, change, log };
}

async function setup(options: Partial<UsageMeteringOptions> & { transitions: CommerceUsageRunningTransitions }, root?: string) {
  const dir = root ?? await mkdtemp(path.join(os.tmpdir(), "fluxiq-metering-"));
  if (root === undefined) roots.push(dir);
  const clock = { nowMs: 0 };
  const metering = createUsageMetering({ root: dir, now: () => clock.nowMs, intervalMs: 5 * MIN, deployment: "service", environments: { listAll: async () => [] }, ...options });
  closers.push(() => metering.close());
  return { metering, clock, root: dir };
}

const INSTALL = () => ({ poolId: "pool-1", poolOwner: "install" as const });
const summary = (metering: ReturnType<typeof createUsageMetering>) => metering.ledger.summarize({ accountId: "account-a", fromMs: 0, toMs: 1e12 });

it("records one event per running interval, from the opening change to the next stopped one, with its pool and charge", async () => {
  const changes = source();
  const world = await setup({ transitions: changes.port, placement: INSTALL });
  changes.change("t-1", "running", 1_000);
  await world.metering.sample();
  expect(await summary(world.metering)).toEqual([]);
  changes.change("t-2", "stopped", 1_000 + 7 * MIN);
  await world.metering.sample();
  expect(await summary(world.metering)).toEqual([{ meter: "dedicated-environment", unit: "ms", quantity: 7 * MIN, workspaceId: "workspace-a", environmentId: "env-a", poolOwner: "install", chargeable: true }]);
  expect(await world.metering.ledger.get("t-1")).toMatchObject({ intervalStartMs: 1_000, intervalEndMs: 1_000 + 7 * MIN, source: "transitions", poolId: "pool-1", poolOwner: "install", chargeable: true });
});

it("reports an open interval up to now without appending it", async () => {
  const changes = source();
  const world = await setup({ transitions: changes.port, placement: INSTALL });
  changes.change("t-1", "running", 0);
  await world.metering.sample();
  world.clock.nowMs = 3 * MIN;
  expect(await world.metering.summarize({ accountId: "account-a", fromMs: 0, toMs: 1e12 })).toEqual([{ meter: "dedicated-environment", unit: "ms", quantity: 3 * MIN, workspaceId: "workspace-a", environmentId: "env-a", poolOwner: "install", chargeable: true }]);
  expect(await summary(world.metering)).toEqual([]);
  changes.change("t-2", "stopped", 4 * MIN);
  await world.metering.sample();
  expect(await world.metering.summarize({ accountId: "account-a", fromMs: 0, toMs: 1e12 })).toEqual([expect.objectContaining({ quantity: 4 * MIN })]);
});

it("never bills a repeated or retried change twice, across a restart", async () => {
  const changes = source();
  const first = await setup({ transitions: changes.port, placement: INSTALL });
  changes.change("t-1", "running", 0);
  changes.change("t-1", "running", 10);
  await first.metering.sample();
  changes.change("t-2", "stopped", 2 * MIN);
  changes.change("t-2", "stopped", 2 * MIN);
  await first.metering.sample();
  await first.metering.close();
  // A restarted process asks from the start (its source lost its place) and is told every change again.
  const second = await setup({ transitions: { list: async () => ({ cursor: "again", transitions: changes.log }) }, placement: INSTALL }, first.root);
  await second.metering.sample();
  await second.metering.sample();
  expect(await summary(second.metering)).toEqual([expect.objectContaining({ quantity: 2 * MIN })]);
});

it("keeps its cursor and open intervals across a restart, so a stop after it closes the interval opened before", async () => {
  const changes = source();
  const first = await setup({ transitions: changes.port, placement: INSTALL });
  changes.change("t-1", "running", 0);
  await first.metering.sample();
  await first.metering.close();
  const seen: Array<string | null> = [];
  const watching: CommerceUsageRunningTransitions = {
    async list(query) {
      seen.push(query.afterCursor);
      return changes.port.list(query);
    }
  };
  const second = await setup({ transitions: watching, placement: INSTALL }, first.root);
  changes.change("t-2", "stopped", 5 * MIN);
  await second.metering.sample();
  expect(seen).toEqual(["1"]);
  expect(await summary(second.metering)).toEqual([expect.objectContaining({ quantity: 5 * MIN })]);
});

it("splits chargeable from recorded-only: workspace pools, unknown placement and non-service deployments are never charged", async () => {
  const changes = source();
  const placements: Record<string, { poolId: string; poolOwner: "install" | "workspace" }> = { "env-a": { poolId: "p-install", poolOwner: "install" }, "env-b": { poolId: "p-own", poolOwner: "workspace" } };
  const world = await setup({ transitions: changes.port, placement: (id) => placements[id] });
  for (const id of ["env-a", "env-b", "env-c"]) changes.change(`${id}-1`, "running", 0, id);
  for (const id of ["env-a", "env-b", "env-c"]) changes.change(`${id}-2`, "stopped", MIN, id);
  await world.metering.sample();
  const rows = await summary(world.metering);
  expect(rows).toContainEqual(expect.objectContaining({ environmentId: "env-a", poolOwner: "install", chargeable: true }));
  expect(rows).toContainEqual(expect.objectContaining({ environmentId: "env-b", poolOwner: "workspace", chargeable: false }));
  expect(rows).toContainEqual(expect.objectContaining({ environmentId: "env-c", poolOwner: "unknown", chargeable: false }));
  expect(await world.metering.ledger.get("env-c-1")).toMatchObject({ poolId: null });

  const selfHosted = await setup({ transitions: changes.port, placement: INSTALL, deployment: "self-hosted" });
  await selfHosted.metering.sample();
  expect((await summary(selfHosted.metering)).every((row) => !row.chargeable)).toBe(true);
});

it("asks for the placement again when the interval closes if it was unknown when it opened", async () => {
  const changes = source();
  let known = false;
  const world = await setup({ transitions: changes.port, placement: () => known ? { poolId: "pool-1", poolOwner: "install" } : undefined });
  changes.change("t-1", "running", 0);
  await world.metering.sample();
  known = true;
  changes.change("t-2", "stopped", MIN);
  await world.metering.sample();
  expect(await world.metering.ledger.get("t-1")).toMatchObject({ poolOwner: "install", chargeable: true });
});

it("meters data stored in byte-ms from the injected measurement only, and reports a failed reading without losing the rest", async () => {
  const changes = source();
  let failing = false;
  const world = await setup({
    transitions: changes.port,
    workspaces: async () => [{ accountId: "account-a", workspaceId: "workspace-a" }],
    dataBytes: async (workspaceId) => {
      expect(workspaceId).toBe("workspace-a");
      if (failing) throw new Error("no reading");
      return 1_000;
    }
  });
  await world.metering.sample();
  world.clock.nowMs = 6 * MIN;
  await world.metering.sample();
  expect(await summary(world.metering)).toContainEqual({ meter: "storage", unit: "byte-ms", quantity: 1_000 * 5 * MIN, workspaceId: "workspace-a", environmentId: null, poolOwner: "none", chargeable: false });
  failing = true;
  changes.change("t-1", "running", 0);
  changes.change("t-2", "stopped", MIN);
  world.clock.nowMs = 12 * MIN;
  await expect(world.metering.sample()).rejects.toBeInstanceOf(AggregateError);
  // The running interval was recorded despite the failed reading.
  expect(await world.metering.ledger.get("t-1")).not.toBeNull();
});

it("meters no data stored without a measurement", async () => {
  const changes = source();
  const world = await setup({ transitions: changes.port });
  await world.metering.sample();
  world.clock.nowMs = 6 * MIN;
  await world.metering.sample();
  expect(await summary(world.metering)).toEqual([]);
});
