// @fluxiq-test-group real-sql
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  seedPredictionEntry,
  type PredictionTransitionEntry
} from "../../../../../runtime/next-action-prediction/index.ts";
import {
  PREDICTION_STORE_FOLDER,
  createNextActionPredictionStore,
  type PredictionStorePaths
} from "../index.ts";

const cleanups: string[] = [];

afterEach(async () => {
  for (const dir of cleanups.splice(0)) {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  }
});

function createDiskPaths(root: string): PredictionStorePaths {
  return {
    root,
    projectFile(projectId: string, ...parts: string[]) {
      return path.join(root, projectId, ...parts);
    }
  };
}

function makeEntry(input: {
  matchTier?: "settled" | "coarse";
  stateSignature: string;
  intentKey: string;
  confidence?: number;
  nowMs?: number;
  toolId?: string;
}): PredictionTransitionEntry {
  const seeded = seedPredictionEntry({
    environmentId: "env.1",
    matchTier: input.matchTier ?? "settled",
    stateSignature: input.stateSignature,
    intentKey: input.intentKey,
    predictedAction: {
      toolId: input.toolId ?? "env.panel",
      actionId: "open",
      params: { state: { $literal: input.stateSignature } }
    },
    preconditions: { requiredNodes: [] },
    nowMs: input.nowMs ?? 1_000
  });
  if (input.confidence === undefined) return seeded;
  return {
    ...seeded,
    stats: {
      ...seeded.stats,
      ewmaConfidence: input.confidence
    }
  };
}

describe("next-action prediction store", () => {
  it("persists entries under <projectDir>/next-action-predictions/<safeSegment(taskId)>.json and reloads them", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-pred-store-"));
    cleanups.push(dir);
    const paths = createDiskPaths(dir);
    const store = createNextActionPredictionStore({ paths, now: () => 2_000 });

    const coarse = makeEntry({ matchTier: "coarse", stateSignature: "coarse_1", intentKey: "intent_1", nowMs: 2_000 });
    const settled = makeEntry({ matchTier: "settled", stateSignature: "settled_1", intentKey: "intent_1", nowMs: 2_000 });
    await store.upsert({ projectId: "proj.1", taskId: "Task / Alpha", entry: coarse, maxEntries: 100, ttlMs: 60_000, nowMs: 2_000 });
    await store.upsert({ projectId: "proj.1", taskId: "Task / Alpha", entry: settled, maxEntries: 100, ttlMs: 60_000, nowMs: 2_000 });
    await store.drained();

    const folder = path.join(dir, "proj.1", PREDICTION_STORE_FOLDER);
    const files = await readdir(folder);
    expect(files).toContain("task_alpha.json");

    const reloaded = createNextActionPredictionStore({ paths, now: () => 2_500 });
    const preferSettled = await reloaded.lookup({
      projectId: "proj.1",
      taskId: "Task / Alpha",
      environmentId: "env.1",
      settledStateSignature: "settled_1",
      coarseStateSignature: "coarse_1",
      intentKey: "intent_1",
      ttlMs: 60_000,
      nowMs: 2_500
    });
    expect(preferSettled?.matchTier).toBe("settled");
    expect(preferSettled?.entry.key).toBe(settled.key);

    const fallbackCoarse = await reloaded.lookup({
      projectId: "proj.1",
      taskId: "Task / Alpha",
      environmentId: "env.1",
      settledStateSignature: "settled_absent",
      coarseStateSignature: "coarse_1",
      intentKey: "intent_1",
      ttlMs: 60_000,
      nowMs: 2_500
    });
    expect(fallbackCoarse?.matchTier).toBe("coarse");
    expect(fallbackCoarse?.entry.key).toBe(coarse.key);
  });

  it("serializes concurrent writes without losing entries and waits in drained()", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-pred-concurrent-"));
    cleanups.push(dir);
    const paths = createDiskPaths(dir);
    const store = createNextActionPredictionStore({ paths, now: () => 1_000 });

    const writes = Array.from({ length: 12 }, (_, index) =>
      store.upsert({
        projectId: "proj.1",
        taskId: "task.race",
        entry: makeEntry({ stateSignature: `state_${String(index)}`, intentKey: "intent_race", nowMs: 1_000 + index }),
        maxEntries: 100,
        ttlMs: 60_000,
        nowMs: 1_000 + index
      })
    );
    await store.drained();
    await Promise.all(writes);

    const listed = await store.list("proj.1", "task.race", { ttlMs: 60_000, nowMs: 2_000 });
    expect(listed).toHaveLength(12);
  });

  it("expires stale entries via ttlMs and evicts lowest-confidence then oldest entries via maxEntries", async () => {
    const store = createNextActionPredictionStore({ now: () => 10_000 });
    const oldStale = makeEntry({ stateSignature: "stale", intentKey: "i", confidence: 0.99, nowMs: 1_000 });
    const weakOld = makeEntry({ stateSignature: "weak_old", intentKey: "i", confidence: 0.3, nowMs: 8_000 });
    const weakNew = makeEntry({ stateSignature: "weak_new", intentKey: "i", confidence: 0.3, nowMs: 9_000 });
    const strong = makeEntry({ stateSignature: "strong", intentKey: "i", confidence: 0.9, nowMs: 9_000 });
    const newest = makeEntry({ stateSignature: "newest", intentKey: "i", confidence: 0.5, nowMs: 10_000 });

    await store.put({ projectId: "p", taskId: "t", entry: oldStale, maxEntries: 10, ttlMs: 5_000, nowMs: 1_000 });
    expect(await store.list("p", "t", { ttlMs: 5_000, nowMs: 10_000 })).toEqual([]);
    expect(
      await store.lookup({
        projectId: "p",
        taskId: "t",
        environmentId: "env.1",
        settledStateSignature: "stale",
        intentKey: "i",
        ttlMs: 5_000,
        nowMs: 10_000
      })
    ).toBeUndefined();

    await store.reset("p", "t");
    await store.put({ projectId: "p", taskId: "t", entry: weakOld, maxEntries: 3, ttlMs: 60_000, nowMs: 10_000 });
    await store.put({ projectId: "p", taskId: "t", entry: weakNew, maxEntries: 3, ttlMs: 60_000, nowMs: 10_000 });
    await store.put({ projectId: "p", taskId: "t", entry: strong, maxEntries: 3, ttlMs: 60_000, nowMs: 10_000 });
    await store.put({ projectId: "p", taskId: "t", entry: newest, maxEntries: 3, ttlMs: 60_000, nowMs: 10_000 });

    const remaining = await store.list("p", "t", { ttlMs: 60_000, nowMs: 10_000 });
    const remainingKeys = remaining.map((entry) => entry.key);
    expect(remainingKeys).toHaveLength(3);
    expect(remainingKeys).toContain(strong.key);
    expect(remainingKeys).toContain(weakNew.key);
    expect(remainingKeys).toContain(newest.key);
    expect(remainingKeys).not.toContain(weakOld.key);
  });

  it("supports manual get/put/delete/reset, sets aside unreadable files, rejects secrets, and runs in memory", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-pred-ops-"));
    cleanups.push(dir);
    const paths = createDiskPaths(dir);
    const store = createNextActionPredictionStore({ paths, now: () => 5_000 });
    const folder = path.join(dir, "proj.1", PREDICTION_STORE_FOLDER);
    const { mkdir } = await import("node:fs/promises");
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "task.corrupt.json"), "{ invalid json", "utf8");

    await expect(store.get("proj.1", "task.corrupt", "any")).resolves.toBeUndefined();
    const entry = makeEntry({ stateSignature: "ok", intentKey: "i", nowMs: 5_000 });
    await store.put({ projectId: "proj.1", taskId: "task.corrupt", entry, maxEntries: 10, ttlMs: 60_000, nowMs: 5_000 });
    expect(await readdir(folder)).toContain("task.corrupt.json.unreadable");
    expect((await store.get("proj.1", "task.corrupt", entry.key))?.key).toBe(entry.key);

    await expect(store.delete("proj.1", "task.corrupt", entry.key)).resolves.toBe(true);
    await expect(store.delete("proj.1", "task.corrupt", entry.key)).resolves.toBe(false);

    await store.put({ projectId: "proj.1", taskId: "task.corrupt", entry, maxEntries: 10, ttlMs: 60_000, nowMs: 5_000 });
    await store.reset("proj.1", "task.corrupt");
    await expect(store.list("proj.1", "task.corrupt")).resolves.toEqual([]);

    const secretEntry = seedPredictionEntry({
      environmentId: "env.1",
      matchTier: "settled",
      stateSignature: "sec",
      intentKey: "i",
      predictedAction: { toolId: "env.auth", params: { credential: { $secret: "hidden" } } },
      preconditions: { requiredNodes: [] },
      nowMs: 5_000
    });
    await expect(
      store.put({ projectId: "proj.1", taskId: "task.sec", entry: secretEntry, maxEntries: 10, ttlMs: 60_000, nowMs: 5_000 })
    ).rejects.toThrow("secret-bound");

    // In-memory fallback with no root.
    const memoryOnly = createNextActionPredictionStore();
    await memoryOnly.put({ projectId: "p", taskId: "t", entry, maxEntries: 10, ttlMs: 60_000, nowMs: 5_000 });
    expect((await memoryOnly.get("p", "t", entry.key))?.key).toBe(entry.key);
    await memoryOnly.reset("p", "t");
    expect(await memoryOnly.list("p", "t")).toEqual([]);
  });
});
