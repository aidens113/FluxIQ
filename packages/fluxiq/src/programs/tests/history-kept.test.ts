// @fluxiq-test-group real-sql
// t1131 finding 16: a program's stored history is never cut to its newest rows. The
// preview a panel reads is a window onto the store, with the total beside it.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { BackgroundTasksService } from "../background-tasks/index.ts";
import { ComputeControlService } from "../compute-control/index.ts";
import { DatabaseManagerService, SQLiteRepository } from "../database-manager/index.ts";
import { DeploymentSyncService } from "../deployment-sync/index.ts";
import { ProductionRunnerService } from "../production-runner/index.ts";

const MANY = 505;

async function withRoot<T>(body: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(path.join(os.tmpdir(), "fluxiq-history-kept-"));
  try {
    return await body(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe("a program keeps every row of its history", () => {
  it("t1131 finding 16: the production runner keeps every run and every execution, and counts the runs", async () => {
    await withRoot(async (root) => {
      const first = new ProductionRunnerService(undefined, { dataDir: root });
      const later = Date.now() + 10_000_000;
      const long = await first.startRun({ name: "Long", loopsTotal: 150 });
      let latest = long;
      for (let loop = 0; loop < 130; loop += 1) latest = await first.advanceRun(long.id, later);
      expect(latest.executions).toHaveLength(131);
      for (let index = 0; index < MANY; index += 1) await first.startRun({ name: `Run ${index}`, initialDelayMs: 10_000_000, nowMs: 10 + index });

      const second = new ProductionRunnerService(undefined, { dataDir: root });
      const snapshot = await second.snapshot();
      expect(snapshot.runsTotal).toBe(MANY + 1);
      expect(snapshot.runs.length).toBeLessThan(MANY + 1);
      const reloaded = await second.advanceRun(long.id, later);
      expect(reloaded.executions).toHaveLength(132);
    });
  }, 120_000);

  it("t1131 finding 16: compute control keeps every command in the store and counts them", async () => {
    await withRoot(async (root) => {
      const first = new ComputeControlService({ dataDir: root });
      await first.upsertNode({ id: "local", label: "Local", status: "online", domainIds: [], capabilities: [] });
      for (let index = 0; index < MANY; index += 1) await first.enqueueCommand({ targetComputeId: "local", kind: "pause", nowMs: index });

      const second = new ComputeControlService({ dataDir: root });
      const snapshot = await second.snapshot(0);
      expect(snapshot.commandsTotal).toBe(MANY);
      expect(snapshot.commands.length).toBeLessThan(MANY);
    });
  }, 120_000);

  it("t1131 finding 16: deployment sync keeps every run", async () => {
    await withRoot(async (root) => {
      const first = new DeploymentSyncService({ sync: () => "synced" }, { dataDir: root });
      await first.upsertTarget({ id: "prod", name: "Production", environment: "prod", status: "idle" });
      for (let index = 0; index < MANY; index += 1) await first.dryRun("prod");

      const second = new DeploymentSyncService({ sync: () => "synced" }, { dataDir: root });
      expect((await second.snapshot()).runs).toHaveLength(MANY);
    });
  }, 120_000);

  it("t1131 finding 16: the database manager keeps every migration run", async () => {
    await withRoot(async (root) => {
      const first = new DatabaseManagerService({ dataDir: root }).registerMigration({ id: "noop", description: "does nothing", up: async () => undefined });
      for (let index = 0; index < MANY; index += 1) await first.runMigration("noop");

      const second = new DatabaseManagerService({ dataDir: root });
      expect((await second.snapshot()).migrationRuns).toHaveLength(MANY);
    });
  }, 120_000);

  it("t1131 finding 16: background tasks keep every run, write only the runs that changed, and count them", async () => {
    await withRoot(async (root) => {
      const kind = "background.tasks";
      const first = new BackgroundTasksService({ repository: new SQLiteRepository({ rootDir: root, kind }), pollIntervalMs: 60_000, stateWriteIntervalMs: 0 });
      first.register({ id: "refresh", name: "Refresh", queue: "default", enabled: true }, () => ({ ok: true }));
      for (let index = 0; index < MANY; index += 1) await first.run("refresh", undefined, 1_000 + index);
      await first.flushPendingWrites();
      await first.close();

      const stored = (await new SQLiteRepository({ rootDir: root, kind }).list({})).filter((record) => record.id.startsWith("run:"));
      expect(stored).toHaveLength(MANY);

      const second = new BackgroundTasksService({ repository: new SQLiteRepository({ rootDir: root, kind }), pollIntervalMs: 60_000, stateWriteIntervalMs: 0 });
      second.register({ id: "refresh", name: "Refresh", queue: "default", enabled: true }, () => ({ ok: true }));
      const snapshot = await second.snapshot();
      expect(snapshot.runsTotal).toBe(MANY);
      expect(snapshot.runs.length).toBeLessThan(MANY);
      expect((await second.detail("refresh", 100, 400)).runs).toHaveLength(100);
      await second.close();
    });
  }, 180_000);
});
